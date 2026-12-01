import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useNavigate,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";

import appCss from "../styles.css?url";
import { Toaster } from "../components/ui/sonner";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { SplashScreen } from "../components/common/SplashScreen";
import { SessionProvider } from "../lib/session";
import { GlobalCallProvider } from "../lib/call-store";
import { NativeAlertModal } from "../components/NativeAlertModal";


import {
  onForegroundNotification,
  onNotificationTap,
  cleanupFCMListeners,
  isCapacitor,
  isCapacitorAndroid,
  isBatteryOptimizationIgnored,
  requestIgnoreBatteryOptimizations,
  showSystemNotification,
  areNativeNotificationsEnabled,
  openNativeNotificationSettings,
  requestNativeNotificationPermission,
} from "../lib/fcm";
import { isChatActive, shouldDeliverNotification, getNotificationDedupKey } from "../lib/active-chat-tracker";
import { handleBackAction } from "../lib/back-handler";
import {
  playMessageNotificationSound,
  startIncomingCallRingtone,
} from "../lib/audio-notifications";
import { getInitialTheme, applyTheme } from "../lib/theme-manager";

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className="light-theme">
      <head>
        <HeadContent />
      </head>
      <body suppressHydrationWarning className="light-theme">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function NotFoundComponent() {
  return (
    <RootDocument>
      <div className="flex min-h-screen items-center justify-center bg-bg px-4">
        <div className="max-w-md text-center">
          <h1 className="text-7xl font-bold text-foreground">404</h1>
          <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            The page you're looking for doesn't exist or has been moved.
          </p>
          <div className="mt-6">
            <Link
              to="/"
              className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              Go home
            </Link>
          </div>
        </div>
      </div>
    </RootDocument>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error("[TanStack Router Root Boundary Caught Error]:", {
    name: error?.name,
    message: error?.message,
    stack: error?.stack,
    route: typeof window !== "undefined" ? window.location.pathname : undefined,
  });
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, {
      boundary: "tanstack_root_error_component",
      url: typeof window !== "undefined" ? window.location.href : undefined,
    });

    // Auto-recover chunk load failure / dynamic import failures / React minified errors caused by stale WebView cache
    const isChunkOrNetworkError =
      error?.message?.includes("Failed to fetch dynamically imported module") ||
      error?.message?.includes("Importing a module script failed") ||
      error?.message?.includes("Failed to load") ||
      error?.message?.includes("Minified React error #130") ||
      error?.message?.includes("Minified React error") ||
      error?.name === "ChunkLoadError";

    if (isChunkOrNetworkError && typeof window !== "undefined") {
      const attempts = parseInt(sessionStorage.getItem("chunk_reload_attempt") || "0", 10);
      if (attempts < 2) {
        sessionStorage.setItem("chunk_reload_attempt", String(attempts + 1));
        try {
          if ("caches" in window) {
            caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))));
          }
          if ("serviceWorker" in navigator) {
            navigator.serviceWorker
              .getRegistrations()
              .then((regs) => Promise.all(regs.map((r) => r.unregister())));
          }
          (window as any).FormbharoNativeBridge?.clearAppCache?.();
        } catch (_) { }
        const url = new URL(window.location.href);
        url.searchParams.set("_reload", Date.now().toString());
        window.location.replace(url.toString());
      }
    }
  }, [error]);

  const errorMessage =
    error instanceof Error
      ? `${error.name ? `${error.name}: ` : ""}${error.message}`
      : typeof error === "string"
        ? error
        : "";

  return (
    <RootDocument>
      <div className="flex min-h-screen items-center justify-center bg-bg px-4">
        <div className="max-w-md text-center">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            This page didn't load
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Something went wrong on our end. You can try refreshing or head back home.
          </p>
          {errorMessage && (
            <div className="mt-4 p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-xs text-destructive text-left font-mono break-all max-h-36 overflow-y-auto">
              {errorMessage}
            </div>
          )}
          {error?.stack && (
            <details className="mt-3 text-left">
              <summary className="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer font-medium select-none">
                Show technical stack trace
              </summary>
              <pre className="mt-2 p-2.5 rounded-lg bg-surface-2 border border-border-subtle text-[10px] text-text-muted font-mono whitespace-pre-wrap max-h-48 overflow-y-auto">
                {error.stack}
              </pre>
            </details>
          )}
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <button
              onClick={async () => {
                if (typeof window !== "undefined") {
                  sessionStorage.clear();
                  try {
                    if ("caches" in window) {
                      const keys = await caches.keys();
                      await Promise.all(keys.map((k) => caches.delete(k)));
                    }
                    if ("serviceWorker" in navigator) {
                      const regs = await navigator.serviceWorker.getRegistrations();
                      await Promise.all(regs.map((r) => r.unregister()));
                    }
                    (window as any).FormbharoNativeBridge?.clearAppCache?.();
                  } catch (_) { }
                  const url = new URL(window.location.href);
                  url.searchParams.set("_b", Date.now().toString());
                  window.location.replace(url.toString());
                } else {
                  router.invalidate();
                  reset();
                }
              }}
              className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 cursor-pointer"
            >
              Try again
            </button>
            <a
              href="/"
              onClick={() => {
                if (typeof window !== "undefined") {
                  sessionStorage.clear();
                }
              }}
              className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent cursor-pointer"
            >
              Go home
            </a>
          </div>
        </div>
      </div>
    </RootDocument>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        httpEquiv: "Content-Security-Policy",
        content: "upgrade-insecure-requests",
      },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover",
      },
      { title: "Formbhro — Online Form Filling & Government Exam Assistance" },
      {
        name: "description",
        content:
          "Formbhro (formbhro.com) is India's trusted digital form assistance and CSC platform. Get expert help with Government Exams (UPSC, SSC, Railway, Banking), Admissions, Jobs, Passport, PAN Card & Certificates starting at ₹49.",
      },
      {
        name: "keywords",
        content:
          "Formbhro, form bhro, formbhro.com, formbhro.in, online form filling, sarkari naukri form, sarkari exam form, upsc form, ssc form, railway form, pan card apply, passport form assistance, csc center online, admission form online",
      },
      { name: "author", content: "Formbhro" },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" },
      { property: "og:site_name", content: "Formbhro" },
      { property: "og:title", content: "Formbhro — Online Form Filling & Government Exam Assistance" },
      {
        property: "og:description",
        content:
          "Get expert assistance for your forms in real-time. Fast, secure, and error-free form filling starting at ₹49.",
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "https://formbhro.com" },
      { property: "og:image", content: "https://formbhro.com/icon-512.png" },
      { property: "og:image:width", content: "512" },
      { property: "og:image:height", content: "512" },
      { property: "og:image:alt", content: "Formbhro Logo" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:site", content: "@formbhro" },
      { name: "twitter:title", content: "Formbhro — Online Form Filling & Government Exam Assistance" },
      { name: "twitter:description", content: "Error-free form filling for Govt Exams, Jobs, Passport, PAN Card & more starting at ₹49." },
      { name: "twitter:image", content: "https://formbhro.com/icon-512.png" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "apple-mobile-web-app-title", content: "Formbhro" },
      { name: "theme-color", content: "#09090b" },
      {
        "script:ld+json": {
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Organization",
              "@id": "https://formbhro.com/#organization",
              "name": "Formbhro",
              "url": "https://formbhro.com",
              "logo": {
                "@type": "ImageObject",
                "url": "https://formbhro.com/icon-512.png",
                "width": 512,
                "height": 512,
              },
              "sameAs": ["https://formbhro.in"],
            },
            {
              "@type": "WebSite",
              "@id": "https://formbhro.com/#website",
              "url": "https://formbhro.com",
              "name": "Formbhro",
              "publisher": { "@id": "https://formbhro.com/#organization" },
              "potentialAction": {
                "@type": "SearchAction",
                "target": "https://formbhro.com/?q={search_term_string}",
                "query-input": "required name=search_term_string",
              },
            },
          ],
        },
      },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "canonical", href: "https://formbhro.com" },
      { rel: "icon", href: "/favicon.ico", sizes: "any" },
      { rel: "icon", href: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { rel: "icon", href: "/icon-512.png", type: "image/png", sizes: "512x512" },
      { rel: "shortcut icon", href: "/favicon.png" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", sizes: "180x180", href: "/icon-192.png" },
    ],
  }),
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const navigate = useNavigate();
  const [nativeAlert, setNativeAlert] = useState<{ open: boolean; type: "notification" | "battery" }>({ open: false, type: "notification" });

  // Auto-upgrade to secure HTTPS on web production if accessed via insecure HTTP
  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      window.location.protocol === "http:" &&
      !window.location.hostname.includes("localhost") &&
      !window.location.hostname.includes("127.0.0.1")
    ) {
      window.location.replace(
        "https://" + window.location.host + window.location.pathname + window.location.search + window.location.hash,
      );
    }
  }, []);

  // Normalize /index.html to / for Capacitor Android asset loader
  useEffect(() => {
    if (typeof window !== "undefined" && window.location.pathname.endsWith("/index.html")) {
      window.history.replaceState(null, "", "/");
    }
  }, []);

  // Eagerly unregister any service worker or stale workbox cache in Capacitor APK
  useEffect(() => {
    if (typeof window !== "undefined" && isCapacitor()) {
      try {
        if ("serviceWorker" in navigator) {
          navigator.serviceWorker.getRegistrations().then((registrations) => {
            for (const r of registrations) {
              r.unregister();
            }
          });
        }
        if ("caches" in window) {
          caches.keys().then((keys) => {
            for (const k of keys) {
              caches.delete(k);
            }
          });
        }
      } catch (_) { }
    }
  }, []);

  useEffect(() => {
    applyTheme(getInitialTheme());
  }, []);

  useEffect(() => {
    if (!isCapacitorAndroid()) return;
    const timer = setTimeout(() => {
      try {
        // 1. Check if Android notification bar permissions are enabled (especially Android 13+)
        const hasDeclinedNotification = localStorage.getItem("formbhro:notification_perm_declined");
        if (!areNativeNotificationsEnabled() && !hasDeclinedNotification) {
          setNativeAlert({ open: true, type: "notification" });
          return;
        }

        // 2. Background battery optimization exemption
        const hasPromptedBattery = localStorage.getItem("formbhro:battery_opt_prompted");
        if (!hasPromptedBattery && !isBatteryOptimizationIgnored()) {
          setNativeAlert({ open: true, type: "battery" });
        }
      } catch (_) { }
    }, 1500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!isCapacitor()) return;

    // Handle OAuth deep link from system browser for both Warm Start and Cold Start
    const handleOAuthDeepLink = async (rawUrl: string) => {
      if (
        !rawUrl ||
        (!rawUrl.includes("oauth-callback") &&
          !rawUrl.includes("access_token") &&
          !rawUrl.includes("code="))
      )
        return;

      try {
        const { Browser } = await import("@capacitor/browser");
        await Browser.close().catch(() => { });

        let accessToken: string | null = null;
        let refreshToken: string | null = null;
        let authCode: string | null = null;

        // 1. Check hash fragment (e.g. #access_token=...&refresh_token=...)
        const hashIndex = rawUrl.indexOf("#");
        if (hashIndex !== -1) {
          const hashStr = rawUrl.substring(hashIndex + 1);
          const hashParams = new URLSearchParams(hashStr);
          accessToken = hashParams.get("access_token");
          refreshToken = hashParams.get("refresh_token");
          authCode = hashParams.get("code");
        }

        // 2. Check query string fallback (e.g. ?access_token=...&refresh_token=... or ?code=...)
        if (!accessToken || !refreshToken) {
          const queryIndex = rawUrl.indexOf("?");
          if (queryIndex !== -1) {
            const cleanQuery =
              hashIndex !== -1 && hashIndex > queryIndex
                ? rawUrl.substring(queryIndex + 1, hashIndex)
                : rawUrl.substring(queryIndex + 1);
            const searchParams = new URLSearchParams(cleanQuery);
            accessToken = accessToken || searchParams.get("access_token");
            refreshToken = refreshToken || searchParams.get("refresh_token");
            authCode = authCode || searchParams.get("code");
          }
        }

        // 3. Check Android Intent URI extras (e.g. intent://oauth-callback#Intent;...;S.access_token=...;S.refresh_token=...;end)
        if (!accessToken || !refreshToken) {
          const tokenMatch = rawUrl.match(/S\.access_token=([^;]+)/);
          const refreshMatch = rawUrl.match(/S\.refresh_token=([^;]+)/);
          if (tokenMatch && refreshMatch) {
            accessToken = decodeURIComponent(tokenMatch[1]);
            refreshToken = decodeURIComponent(refreshMatch[1]);
          }
        }

        const { supabase } = await import("../integrations/supabase/client");

        if (accessToken && refreshToken) {
          try {
            if (accessToken.includes("%")) accessToken = decodeURIComponent(accessToken);
            if (refreshToken.includes("%")) refreshToken = decodeURIComponent(refreshToken);
          } catch (_) { }

          const { data, error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });

          if (error) {
            console.error("[Root] setSession error from deep link:", error.message);
            return;
          }

          if (data?.session) {
            try {
              const { Browser } = await import("@capacitor/browser");
              await Browser.close();
            } catch (_) { }
            localStorage.setItem("formbhro:last_workspace", "user");
            const redirectPath =
              localStorage.getItem("formbhro:redirect") ||
              sessionStorage.getItem("formbhro:redirect") ||
              "/app";
            // Use router navigate to preserve the React tree and avoid recreating
            // the SessionProvider (which caused the double-login screen race).
            void navigate({ to: redirectPath as "/app", replace: true });
          }
        } else if (authCode) {
          const { data, error } = await supabase.auth.exchangeCodeForSession(
            decodeURIComponent(authCode),
          );
          if (error) {
            console.error("[Root] exchangeCode error from deep link:", error.message);
            return;
          }

          if (data?.session) {
            try {
              const { Browser } = await import("@capacitor/browser");
              await Browser.close();
            } catch (_) { }
            localStorage.setItem("formbhro:last_workspace", "user");
            const redirectPath =
              localStorage.getItem("formbhro:redirect") ||
              sessionStorage.getItem("formbhro:redirect") ||
              "/app";
            // Use router navigate to preserve the React tree and avoid recreating
            // the SessionProvider (which caused the double-login screen race).
            void navigate({ to: redirectPath as "/app", replace: true });
          }
        }
      } catch (e) {
        console.error("[Root] Failed to parse OAuth callback URL:", e);
      }
    };

    if (isCapacitor()) {
      import("@capacitor/app").then(({ App }) => {
        // Hardware back button handler for Android
        App.addListener("backButton", ({ canGoBack }) => {
          // If a modal, sheet, or preview is open, consume back action to dismiss it smoothly
          if (handleBackAction()) {
            return;
          }
          const path = window.location.pathname;
          if (path === "/app" || path === "/" || path === "/auth") {
            App.exitApp();
          } else if (path === "/admin/login" || path === "/team/login") {
            if (canGoBack && window.history.length > 1) {
              window.history.back();
            } else {
              void navigate({ to: "/" });
            }
          } else if (!canGoBack) {
            App.exitApp();
          } else {
            window.history.back();
          }
        });

        // Warm Start listener
        App.addListener("appUrlOpen", (data) => {
          if (data?.url) void handleOAuthDeepLink(data.url);
        });

        // Window custom event listener dispatched from MainActivity
        const onCustomAppUrl = (e: Event) => {
          const detail = (e as CustomEvent)?.detail;
          if (detail?.url) void handleOAuthDeepLink(detail.url);
        };
        window.addEventListener("appUrlOpen", onCustomAppUrl);

        // Cold Start listener
        App.getLaunchUrl()
          .then((launchUrl) => {
            if (launchUrl?.url) void handleOAuthDeepLink(launchUrl.url);
          })
          .catch((e) => {
            console.warn("[Root] getLaunchUrl error:", e);
          });
      });
    }

    // Register FCM foreground notification handler → plays chime, triggers OS notification & shows rich top toast
    void onForegroundNotification((title, body, data) => {
      const isCall =
        data?.type === "call" ||
        data?.notification_type === "call" ||
        Boolean(data?.callSessionId) ||
        Boolean(title && title.toLowerCase().includes("call"));
      if (isCall) {
        // Suppress generic toast/chime/notification: calls are handled exclusively
        return;
      }

      // Suppress sound, system notification, and toast if the user is already viewing the target chat
      const isCurrentChatActive = isChatActive({
        requestId: data?.requestId,
        chatRoomId: data?.chatRoomId,
        route: data?.route,
      });
      if (isCurrentChatActive) {
        return;
      }

      const notifKey = getNotificationDedupKey({
        type: data?.type || "message",
        messageId: data?.messageId || data?.id,
        requestId: data?.requestId,
        chatRoomId: data?.chatRoomId,
        callSessionId: data?.callSessionId,
        title,
        body,
      });
      if (!shouldDeliverNotification(notifKey)) {
        return;
      }

      playMessageNotificationSound();

      // Display system notification if permission granted
      showSystemNotification(title, body, {
        data,
        onClick: () => {
          if (data?.route) {
            window.location.href = data.route;
          } else if (data?.requestId) {
            void navigate({
              to: "/app/chats/$requestId",
              params: { requestId: data.requestId },
            });
          }
        },
      });

      toast(title, {
        description: body,
        duration: 6000,
        action: data?.requestId
          ? {
            label: "Open chat",
            onClick: () =>
              void navigate({
                to: "/app/chats/$requestId",
                params: { requestId: data.requestId },
              }),
          }
          : undefined,
      });
    });

    // Register FCM notification tap handler → navigates to the relevant route safely via router
    void onNotificationTap((path) => {
      if (!path) return;
      try {
        void navigate({ to: path as any });
      } catch (_) {
        window.history.pushState(null, "", path);
      }
    });

    // Native intent route dispatch listener
    const handleNativeNav = (e: any) => {
      const target = e.detail?.route;
      if (target) {
        try {
          void navigate({ to: target as any });
        } catch (_) {
          window.history.pushState(null, "", target);
        }
      }
    };
    window.addEventListener("formbhro:navigate", handleNativeNav);

    if (typeof window !== "undefined" && (window as any).__FORMBHARO_PENDING_ROUTE__) {
      const target = (window as any).__FORMBHARO_PENDING_ROUTE__;
      delete (window as any).__FORMBHARO_PENDING_ROUTE__;
      try {
        void navigate({ to: target as any });
      } catch (_) { }
    }

    return () => {
      window.removeEventListener("formbhro:navigate", handleNativeNav);
      cleanupFCMListeners();
    };
  }, [navigate]);

  return (
    <RootDocument>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <GlobalCallProvider>
            {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
            <SplashScreen />
            <Outlet />
            <NativeAlertModal
              open={nativeAlert.open}
              type={nativeAlert.type}
              onAction={() => {
                if (nativeAlert.type === "notification") {
                  requestNativeNotificationPermission();
                  setTimeout(() => {
                    if (!areNativeNotificationsEnabled()) {
                      openNativeNotificationSettings();
                    }
                  }, 600);
                  setNativeAlert({ open: false, type: "notification" });
                } else {
                  localStorage.setItem("formbhro:battery_opt_prompted", "1");
                  requestIgnoreBatteryOptimizations();
                  setNativeAlert({ open: false, type: "battery" });
                }
              }}
              onDismiss={() => {
                if (nativeAlert.type === "battery") {
                  localStorage.setItem("formbhro:battery_opt_prompted", "1");
                } else {
                  localStorage.setItem("formbhro:notification_perm_declined", "1");
                }
                setNativeAlert((prev) => ({ ...prev, open: false }));
              }}
            />
            <Toaster
              position="top-center"
              toastOptions={{
                style: {
                  marginTop: "max(0.5rem, env(safe-area-inset-top))",
                },
              }}
            />

          </GlobalCallProvider>
        </SessionProvider>
      </QueryClientProvider>
    </RootDocument>
  );
}
