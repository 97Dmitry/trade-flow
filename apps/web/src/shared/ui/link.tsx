import NextLink from "next/link";
import type { ComponentProps } from "react";

// Не запрашиваем закрытые данные и снимки каталога до перехода пользователя.
export function Link(props: Omit<ComponentProps<typeof NextLink>, "prefetch">) {
  return <NextLink {...props} prefetch={false} />;
}
