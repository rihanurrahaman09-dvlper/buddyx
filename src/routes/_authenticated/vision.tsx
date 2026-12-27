import { createFileRoute } from "@tanstack/react-router";
import { VisionDashboard } from "@/vision";

export const Route = createFileRoute("/_authenticated/vision")({
  head: () => ({ meta: [{ title: "Vision & Privacy — BuddyX" }] }),
  component: VisionPage,
});

function VisionPage() {
  return <VisionDashboard />;
}
