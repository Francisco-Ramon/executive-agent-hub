import { Outlet, Link, createRootRoute, HeadContent, Scripts, useRouterState } from "@tanstack/react-router";
import { Toaster } from "sonner";
import appCss from "../styles.css?url";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-gradient">404</h1>
        <h2 className="mt-4 text-xl font-semibold">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">This page doesn't exist in Mr. Cisco.</p>
        <div className="mt-6">
          <Link to="/" className="inline-flex items-center justify-center rounded-lg gradient-primary text-primary-foreground px-4 py-2 text-sm font-medium shadow-glow">
            Back to dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" },
      { title: "Mr. Cisco — Executive AI Platform" },
      { name: "description", content: "Your AI executive assistant for WhatsApp, tasks, and executive workflows." },
      { name: "theme-color", content: "#090d16" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "apple-mobile-web-app-title", content: "Mr. Cisco" },
      { property: "og:title", content: "Mr. Cisco — Executive AI Platform" },
      { property: "og:description", content: "Your AI executive assistant for WhatsApp, tasks, and executive workflows." },
      { property: "og:type", content: "website" },
      { property: "og:image", content: "/icon-512.png" }
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/png", href: "/icon-192.png" },
      { rel: "apple-touch-icon", href: "/icon-512.png" }
    ],
  }),
  shellComponent: RootShell,
  component: () => <Outlet />,
  notFoundComponent: NotFoundComponent,
});

function RootShell({ children }: { children: React.ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const manifestHref = pathname.startsWith("/live") ? "/manifest-live.json" : "/manifest.json";

  return (
    <html lang="en">
      <head>
        <HeadContent />
        <link rel="manifest" href={manifestHref} />
      </head>
      <body>
        {children}
        <Toaster theme="dark" position="top-right" />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              if ('serviceWorker' in navigator) {
                window.addEventListener('load', () => {
                  navigator.serviceWorker.register('/sw.js').catch(() => {});
                });
              }
            `,
          }}
        />
        <Scripts />
      </body>
    </html>
  );
}
