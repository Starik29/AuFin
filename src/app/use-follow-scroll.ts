import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/** Лента «прилипает» к низу, если до конца осталось не больше стольких пикселей. */
const STICK_PX = 40;
/** Обычная скорость прокрутки, пикселей в секунду. Большой кусок текста едет быстрее. */
const BASE_SPEED = 60;

/** Положение элемента внутри прокручиваемой ленты (не зависит от прокрутки). */
function topInside(box: HTMLElement, el: HTMLElement) {
  return el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
}

/**
 * Плавно ведёт ленту вниз за новым текстом.
 * - Новый текст выезжает снизу с ровной скоростью, без рывков.
 * - Оригинал стоит над переводом и тоже растёт: чтобы перевод не прыгал под глазами,
 *   лента сдвигается ровно на столько, на сколько вырос текст над ним.
 * - Если пользователь прокрутил вверх, лента стоит на месте, пока он не вернётся вниз.
 *
 * anchorRef: перевод последнего сообщения; anchorKey: id этого сообщения;
 * content: при его изменении лента догоняет низ.
 */
export function useFollowScroll(
  boxRef: RefObject<HTMLElement | null>,
  anchorRef: RefObject<HTMLElement | null>,
  anchorKey: string | undefined,
  content: unknown,
) {
  const s = useRef({
    following: true,
    touching: false,
    frame: 0,
    speed: 0,
    lastTop: 0,
    anchorKey: undefined as string | undefined,
    anchorTop: null as number | null,
  });

  const run = useCallback(() => {
    const state = s.current;
    const box = boxRef.current;
    if (!box || state.frame || !state.following) return;
    const bottom = () => box.scrollHeight - box.clientHeight;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      box.scrollTop = bottom();
      return;
    }
    let previous = performance.now();
    // scrollTop в части браузеров округляется, поэтому точное положение храним сами.
    let position = box.scrollTop;
    state.speed = 0;
    const step = (now: number) => {
      state.frame = 0;
      if (!state.following) return;
      const dt = Math.min(Math.max(now - previous, 0) / 1000, 0.05);
      previous = now;
      if (state.touching) {
        state.speed = 0;
        position = box.scrollTop;
      } else {
        if (Math.abs(box.scrollTop - position) > 1.5) position = box.scrollTop;
        const left = bottom() - position;
        if (left <= 0.5) {
          box.scrollTop = bottom();
          return;
        }
        // Мягкий разгон, ровный ход, мягкая остановка.
        const target = Math.min(Math.max(BASE_SPEED, left / 3), left * 3 + 8);
        state.speed = Math.min(state.speed + (target - state.speed) * Math.min(1, dt * 5), target);
        position += Math.min(left, state.speed * dt);
        box.scrollTop = position;
      }
      state.frame = requestAnimationFrame(step);
    };
    state.frame = requestAnimationFrame(step);
  }, [boxRef]);

  // Кто прокрутил: лента сама едет только вниз, значит движение вверх сделал пользователь.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const state = s.current;
    const onScroll = () => {
      const left = box.scrollHeight - box.clientHeight - box.scrollTop;
      if (box.scrollTop < state.lastTop - 1 && left > 4) state.following = false;
      else if (left <= STICK_PX) state.following = true;
      state.lastTop = box.scrollTop;
      run();
    };
    const onTouch = (e: TouchEvent) => {
      state.touching = e.touches.length > 0;
    };
    // Поворот экрана или изменение размеров: текст переверстался, запоминаем место заново.
    const resize = new ResizeObserver(() => {
      if (anchorRef.current) state.anchorTop = topInside(box, anchorRef.current);
      run();
    });
    resize.observe(box);
    box.addEventListener("scroll", onScroll, { passive: true });
    box.addEventListener("touchstart", onTouch, { passive: true });
    box.addEventListener("touchend", onTouch, { passive: true });
    box.addEventListener("touchcancel", onTouch, { passive: true });
    return () => {
      resize.disconnect();
      box.removeEventListener("scroll", onScroll);
      box.removeEventListener("touchstart", onTouch);
      box.removeEventListener("touchend", onTouch);
      box.removeEventListener("touchcancel", onTouch);
      cancelAnimationFrame(state.frame);
      state.frame = 0;
    };
  }, [boxRef, anchorRef, run]);

  // До отрисовки: удержать перевод на месте, затем плавно поехать к новому тексту.
  useLayoutEffect(() => {
    const state = s.current;
    const box = boxRef.current;
    if (!box) return;
    const anchor = anchorRef.current;
    const top = anchor ? topInside(box, anchor) : null;
    if (top !== null && state.anchorTop !== null && state.anchorKey === anchorKey) {
      const grown = top - state.anchorTop;
      if (grown > 0 && (state.following || state.anchorTop < box.scrollTop)) box.scrollTop += grown;
    }
    state.anchorKey = anchorKey;
    state.anchorTop = top;
    run();
  }, [boxRef, anchorRef, anchorKey, content, run]);

  /** Снова следовать за текстом, например при старте новой записи. */
  return useCallback(() => {
    s.current.following = true;
    run();
  }, [run]);
}
