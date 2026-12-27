import { currentSession } from "@/entities/session/server";
import { GuestRedirect } from "../_providers/session-provider";

export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  return (await currentSession()) ? children : <GuestRedirect />;
}
