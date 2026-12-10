import Link from "next/link";
import { EmptyState } from "@/components/ui/primitives";

export default function NotFound() {
  return (
    <div className="flex flex-col gap-4 py-10">
      <EmptyState title="Page not found">
        There is no page at this address. State profiles use the two-letter code, for example{" "}
        <Link className="link" href="/states/UP">/states/UP</Link>. Try the <Link className="link" href="/">overview</Link>, the{" "}
        <Link className="link" href="/states">State rankings</Link> or search with Ctrl K.
      </EmptyState>
    </div>
  );
}
