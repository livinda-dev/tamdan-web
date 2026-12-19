"use client";

import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import React, { useEffect, useState, useRef } from "react";
import GoogleSignInModal from "@/components/googleButton";
import Alert from "@/components/alert";
import TelegramConnectModal from "@/components/TelegramConnectModal";

function decodeJwtPayload<T = unknown>(jwt?: string): T | null {
  if (!jwt) return null;
  const parts = jwt.split(".");
  if (parts.length < 2) return null;
  const payloadB64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
  try {
    const padded = payloadB64 + "===".slice((payloadB64.length + 3) % 4);
    const json =
      typeof window !== "undefined"
        ? decodeURIComponent(escape(window.atob(padded)))
        : Buffer.from(padded, "base64").toString("utf8");
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

export default function NavBar() {
  const router = useRouter();
  const pathname = usePathname();
  const [logoUrl, setLogoUrl] = useState<string>("/image/LogoTamdan.png");
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [isGoogleModalOpen, setIsGoogleModalOpen] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userName, setUserName] = useState<string | null>(null);
  const [userChatId, setUserChatId] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [userPhoneNumber, setUserPhoneNumber] = useState<string | null>(null);
  const [isTelegramModalOpen, setIsTelegramModalOpen] = useState(false);
  const [telegramModalToken, setTelegramModalToken] = useState<string | null>(null);
  const [alertConfig, setAlertConfig] = useState<{
    text: string;
    status: "error" | "success" | "info" | "warning";
    actionText?: string;
    onAction?: () => void;
  } | null>(null);
  // Must use NEXT_PUBLIC_ prefix so the value is available in the browser bundle
  const telegramBotUsername = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME;
  const handleOpenGoogle = () => {
    setAuthError(null);
    setIsGoogleModalOpen(true);
  };

  const logout = () => {
    try {
      localStorage.removeItem("session");
      localStorage.removeItem("currentEmail");
      localStorage.removeItem("currentIdToken");
      localStorage.removeItem("userId");
      localStorage.removeItem("email");
      localStorage.removeItem("username");
      localStorage.removeItem("user");
      localStorage.removeItem("phone_number");
    } catch { }
    setIsLoggedIn(false);
    router.replace("/");
  };

  useEffect(() => {
    let isMounted = true;
    async function fetchLogo() {
      try {
        const res = await fetch("/api/site-settings");
        if (!res.ok) return;
        const json = await res.json();
        if (json?.ok && json.data?.logo_url && isMounted) {
          setLogoUrl(json.data.logo_url);
        }
      } catch (err) {
        console.error("Failed to load site logo for navbar:", err);
      }
    }
    fetchLogo();
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const err = params.get("auth_error");
      if (err) {
        setAuthError(decodeURIComponent(err));
        setIsGoogleModalOpen(true);
        // Clean up URL parameter without page reload
        const newUrl = window.location.pathname;
        window.history.replaceState({}, document.title, newUrl);
      }
    }
  }, []);

  useEffect(() => {
    async function loadUser() {
      const sessionRaw = localStorage.getItem("session");
      if (!sessionRaw) {
        setIsLoggedIn(false);
        setUserEmail(null);
        setUserName(null);
        return;
      }

      setIsLoggedIn(true);

      try {
        const parsed = JSON.parse(sessionRaw) as { id_token?: string };
        const idToken = parsed.id_token;
        if (!idToken) {
          setIsLoggedIn(false);
          return;
        }

        // Try fetching profile from server (uses same Authorization check as /profile page)
        const res = await fetch("/api/profile", {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const json = await res.json();

        if (json?.ok && json.user) {
          setUserEmail(json.user.email ?? null);
          setUserChatId(json.user.chat_id ?? null);
          setUserPhoneNumber(json.user.phone_number ?? null);
          // prefer username from DB; fall back to name claim
          const nameFromJwt =
            decodeJwtPayload<{ name?: string }>(idToken)?.name ?? null;
          setUserName(json.user.username ?? nameFromJwt);
        } else {
          // fallback to token decode for basic display
          const claims = decodeJwtPayload<{ email?: string; name?: string }>(
            idToken
          );
          setUserEmail(claims?.email ?? null);
          setUserName(claims?.name ?? null);
          setUserPhoneNumber(null);
        }
      } catch (err) {
        console.error("NavBar loadUser failed", err);
        try {
          const parsed = JSON.parse(
            localStorage.getItem("session") || "{}"
          ) as {
            id_token?: string;
          };
          const claims = decodeJwtPayload<{ email?: string; name?: string }>(
            parsed.id_token
          );
          setUserEmail(claims?.email ?? null);
          setUserName(claims?.name ?? null);
        } catch { }
      }
    }

    loadUser();
  }, [pathname]);

  const handleTelegramConnect = async () => {
    if (!userEmail) {
      setAlertConfig({
        text: "Please sign in first before connecting your Telegram account.",
        status: "info",
        actionText: "Sign In",
        onAction: () => handleOpenGoogle(),
      });
      setIsDropdownOpen(false);
      return;
    }

    if (!userPhoneNumber) {
      setAlertConfig({
        text: "Please add a phone number in your profile before connecting Telegram.",
        status: "warning",
        actionText: "Go to Profile",
        onAction: () => router.push("/profile"),
      });
      setIsDropdownOpen(false);
      return;
    }

    try {
      const sessionRaw = localStorage.getItem("session");
      if (!sessionRaw) {
        setAlertConfig({
          text: "Your session has expired. Please log in again.",
          status: "warning",
          actionText: "Sign In",
          onAction: () => handleOpenGoogle(),
        });
        setIsDropdownOpen(false);
        return;
      }

      const parsed = JSON.parse(sessionRaw) as { id_token?: string };
      const idToken = parsed.id_token;

      if (!idToken) {
        setAlertConfig({
          text: "Your session has expired. Please log in again.",
          status: "warning",
          actionText: "Sign In",
          onAction: () => handleOpenGoogle(),
        });
        setIsDropdownOpen(false);
        return;
      }

      // Generate a one-time token for Telegram linking
      // phone_number is sent in the body (it is not embedded in the JWT)
      const res = await fetch("/api/bots/generate-telegram-token", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ phone_number: userPhoneNumber }),
      });

      const json = await res.json();

      if (json.ok && json.token) {
        setTelegramModalToken(json.token);
        setIsTelegramModalOpen(true);
        setIsDropdownOpen(false);
      } else {
        const isPhoneErr = json.error?.toLowerCase()?.includes("phone number");
        setAlertConfig({
          text: json.error || "Failed to generate connection link. Please try again.",
          status: isPhoneErr ? "warning" : "error",
          actionText: isPhoneErr ? "Go to Profile" : undefined,
          onAction: isPhoneErr ? () => router.push("/profile") : undefined,
        });
      }
    } catch (error) {
      console.error("Telegram connect error:", error);
      setAlertConfig({
        text: "Failed to connect to Telegram. Please try again.",
        status: "error",
      });
    }
  };

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        setIsDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [dropdownRef]);

  const linkClass = (path: string) =>
    `px-2 md:px-3 py-2 text-xs md:text-sm font-medium ${pathname === path ? " underline text-color" : "text-color"
    }`;

  return (
    <nav className="background-color shadow-md sticky top-0 z-40">
      <div className="px-4 sm:px-6 md:px-12 lg:px-[120px]">
        <div className="flex h-14 md:h-16 items-center justify-between">
          {/* Logo */}
          <div className="flex flex-shrink-0">
            <Link href="/" className="flex items-center">
              <img
                src={logoUrl || "/image/LogoTamdan.png"}
                alt="Logo"
                className="h-4 md:h-7 w-auto"
              />
            </Link>
          </div>

          {/* Desktop Navigation - Centered */}
          <div className="hidden md:flex absolute left-1/2 transform -translate-x-1/2">
            <div className="flex items-baseline space-x-2 lg:space-x-4">
              <Link href="/interest" className={linkClass("/interest")}>
                INTERESTS
              </Link>
              {isLoggedIn && (
                <Link href="/edition" className={linkClass("/edition")}>
                  EDITION
                </Link>
              )}
              <Link href="/explore" className={linkClass("/explore")}>
                EXPLORES
              </Link>
              <Link href="/faqs" className={linkClass("/faqs")}>
                FAQs
              </Link>
            </div>
          </div>

          {/* Desktop Auth Section */}
          <div className="hidden md:flex items-center space-x-3">
            {isLoggedIn ? (
              <div className="relative" ref={dropdownRef}>
                <button
                  onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                  className="flex items-center justify-center"
                >
                  <p className="text-black cursor-pointer font-bold text-sm">
                    PROFILE.
                  </p>
                </button>
                {isDropdownOpen && (
                  <div className="absolute right-0 mt-2 w-48 bg-white shadow-lg py-1 z-10">
                    <div
                      className="px-4 py-2 hover:bg-gray-100 cursor-pointer"
                      onClick={() => {
                        router.push("/profile");
                        setIsDropdownOpen(false);
                      }}
                    >
                      <p className="text-sm text-gray-700 font-medium">
                        {userName}
                      </p>
                      <p className="text-sm text-gray-500 truncate">
                        {userEmail}
                      </p>
                    </div>
                    <div className="border-t border-gray-100"></div>
                    {userChatId ? (
                      <button
                        onClick={handleTelegramConnect}
                        className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 cursor-pointer"
                      >
                        Go to Telegram Bot
                      </button>
                    ) : (
                      <button
                        onClick={handleTelegramConnect}
                        className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 cursor-pointer"
                      >
                        Connect with telegram
                      </button>
                    )}
                    <div className="border-t border-gray-100"></div>
                    <button
                      onClick={logout}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 hover:text-red-500 cursor-pointer"
                    >
                      Logout
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center space-x-2">
                <button
                  onClick={handleOpenGoogle}
                  className="bg-primary-color text-white px-2 md:px-3 py-2 text-xs md:text-sm cursor-pointer whitespace-nowrap"
                >
                  GET STARTED
                </button>
              </div>
            )}
          </div>

          {/* Mobile Menu Button */}
          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="md:hidden inline-flex items-center justify-center p-2 rounded-md"
            aria-label={isMobileMenuOpen ? "Close menu" : "Open menu"}
          >
            <svg
              className="h-6 w-6 text-color"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              {isMobileMenuOpen ? (
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              ) : (
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 6h16M4 12h16M4 18h16"
                />
              )}
            </svg>
          </button>
        </div>

        {/* Mobile Navigation */}
        {isMobileMenuOpen && (
          <div className="md:hidden pb-3 space-y-1">
            <Link
              href="/interest"
              className="block px-3 py-2 rounded-md text-sm font-medium text-color"
            >
              INTERESTS
            </Link>
            {isLoggedIn && (
              <Link
                href="/edition"
                className="block px-3 py-2 rounded-md text-sm font-medium text-color"
              >
                EDITION
              </Link>
            )}
            <Link
              href="/explore"
              className="block px-3 py-2 rounded-md text-sm font-medium text-color"
            >
              EXPLORES
            </Link>
            <Link
              href="/faqs"
              className="block px-3 py-2 rounded-md text-sm font-medium text-color"
            >
              FAQs
            </Link>
            {isLoggedIn ? (
              <>
                <button
                  onClick={() => {
                    router.push("/profile");
                    setIsMobileMenuOpen(false);
                  }}
                  className="block w-full text-left px-3 py-2 rounded-md text-sm font-medium text-color"
                >
                  PROFILE.
                </button>
                {
                  userChatId ? (
                    <button
                      onClick={() => {
                        handleTelegramConnect();
                        setIsMobileMenuOpen(false);
                      }}
                      className="block w-full text-left px-3 py-2 rounded-md text-sm font-medium text-color"
                    >
                      Go to Telegram Bot
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        handleTelegramConnect();
                        setIsMobileMenuOpen(false);
                      }}
                      className="block w-full text-left px-3 py-2 rounded-md text-sm font-medium text-color"
                    >
                      Connect Telegram
                    </button>
                  )
                }
                <button
                  onClick={() => {
                    logout();
                    setIsMobileMenuOpen(false);
                  }}
                  className="block w-full text-left px-3 py-2 rounded-md text-sm font-medium text-color hover:text-red-500"
                >
                  Logout
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => {
                    handleOpenGoogle();
                    setIsMobileMenuOpen(false);
                  }}
                  className="block w-full text-left px-3 py-2 rounded-md text-sm font-medium bg-primary-color text-white"
                >
                  GET STARTED
                </button>
              </>
            )}
          </div>
        )}
      </div>
      <GoogleSignInModal
        isOpen={isGoogleModalOpen}
        onClose={() => {
          setIsGoogleModalOpen(false);
          setAuthError(null);
        }}
        initialError={authError}
      />

      {/* Telegram Connection Modal (QR Code & Direct Link) */}
      <TelegramConnectModal
        isOpen={isTelegramModalOpen}
        onClose={() => setIsTelegramModalOpen(false)}
        botUsername={telegramBotUsername}
        token={telegramModalToken}
        onSuccess={() => {
          // Re-fetch profile to update chat_id in navbar
          const raw = localStorage.getItem("session");
          if (raw) {
            const session = JSON.parse(raw);
            if (session.id_token) {
              fetch("/api/profile", {
                headers: { Authorization: `Bearer ${session.id_token}` },
              })
                .then((r) => r.json())
                .then((d) => {
                  if (d.ok && d.user?.chat_id) {
                    setUserChatId(d.user.chat_id);
                  }
                })
                .catch(() => {});
            }
          }
        }}
      />

      {/* Styled In-App Alert Box */}
      <Alert
        isOpen={!!alertConfig}
        text={alertConfig?.text || ""}
        status={alertConfig?.status || "info"}
        actionText={alertConfig?.actionText}
        onAction={alertConfig?.onAction}
        onClose={() => setAlertConfig(null)}
      />
    </nav>
  );
}
