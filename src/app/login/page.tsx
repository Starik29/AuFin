import { Suspense } from "react";
import { LoginForm } from "../auth-forms";

async function LoginWithParams({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { error } = await searchParams;
  return <LoginForm linkError={error === "link"} />;
}

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <Suspense fallback={<LoginForm linkError={false} />}>
      <LoginWithParams searchParams={searchParams} />
    </Suspense>
  );
}
