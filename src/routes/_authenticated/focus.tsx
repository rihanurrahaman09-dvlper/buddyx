import { createFileRoute } from "@tanstack/react-router";
import { FocusTimer } from "@/components/FocusTimer";

export const Route = createFileRoute("/_authenticated/focus")({
  head: () => ({ meta: [{ title: "Focus Mode — BuddyX" }] }),
  component: FocusPage,
});

function FocusPage() {
  return <FocusTimer />;
}
