/** Язык интерфейса и шрифты (localStorage, на этом устройстве). */
export const UI_KEY = "aufin.ui";

/** Выполняется до первой отрисовки, чтобы страница не мигала обычным шрифтом. */
export const UI_BOOT_SCRIPT = `try{var u=JSON.parse(localStorage.getItem("${UI_KEY}")||"{}"),r=document.documentElement;if(u.lang)r.lang=u.lang;if(u.interfaceFont)r.style.setProperty("--ui-font",u.interfaceFont);if(u.fonts)r.style.setProperty("--ui-scale",u.fonts.interface.size/16)}catch(e){}`;
