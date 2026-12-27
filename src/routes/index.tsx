import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  beforeLoad: ({ location }) => {
    const rawSearch =
      location.searchStr || (typeof window !== "undefined" ? window.location.search : "");
    const params = new URLSearchParams(rawSearch.replace(/^\?/, ""));
    if (
      params.get("start_auth") === "1" ||
      params.get("desktop_callback") ||
      params.get("desktop_redirect") ||
      params.get("access_token") ||
      params.get("token") ||
      params.get("auth_token")
    ) {
      throw redirect({
        to: "/auth",
        search: Object.fromEntries(params.entries()) as never,
      });
    }
    throw redirect({ to: "/chat" });
  },
});
