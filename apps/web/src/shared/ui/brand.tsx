import { Link } from "./link";

export function Brand({ href = "/market" }: { href?: string }) {
  return (
    <Link className="brand" href={href}>
      <svg viewBox="0 0 40 40" aria-hidden>
        <rect width="40" height="40" rx="11" fill="#204fd5" />
        <path d="M8 12h24L19 29H9l9-12H8Z" fill="white" />
        <path d="M24 29l8-10v10Z" fill="#8ffadc" />
      </svg>
      TradeFlow
    </Link>
  );
}
