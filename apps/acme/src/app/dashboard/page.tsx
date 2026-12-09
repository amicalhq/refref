"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Script from "next/script";
import { refrefConfig } from "@/lib/refref-config";

interface User {
  id: string;
  email: string;
  name: string;
}

/** A Widget JWT for the signed-in user; it names the Program. */
async function widgetToken() {
  const response = await fetch("/api/refref/token", {
    credentials: "include",
  });
  if (!response.ok)
    throw new Error(`Failed to get RefRef token: ${response.statusText}`);
  return (await response.json()) as { token: string };
}

async function initRefRefWidget() {
  // Initialize widget when script loads
  if (typeof window !== "undefined") {
    try {
      // Fetch JWT token and config from backend
      const { token } = await widgetToken();

      const refRefWindow = window as Window & {
        RefRef?: { push(command: [string, ...unknown[]]): void };
      };

      // Initialize window.RefRef array if it doesn't exist
      refRefWindow.RefRef = refRefWindow.RefRef || [];

      // Initialize widget using push pattern (queue-based)
      refRefWindow.RefRef.push([
        "init",
        {
          token,
          // The Widget gets a new token when the API refuses an expired one.
          getToken: async () => (await widgetToken()).token,
          apiUrl: refrefConfig.apiUrl,
        },
      ]);
    } catch (error) {
      console.error("Error initializing RefRef widget:", error);
    }
  }
}

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [storageBonusMb, setStorageBonusMb] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Check if user is authenticated
    fetch("/api/me", {
      credentials: "include",
    })
      .then((res) => {
        if (!res.ok) {
          // Not authenticated, redirect to login
          router.push("/login");
          return null;
        }
        return res.json() as Promise<{ user: User; storageBonusMb: number }>;
      })
      .then((data) => {
        if (data) {
          setUser(data.user);
          setStorageBonusMb(data.storageBonusMb);
        }
        setLoading(false);
      })
      .catch(() => {
        router.push("/login");
      });
  }, [router]);

  const handleLogout = async () => {
    await fetch("/api/logout", {
      method: "POST",
      credentials: "include",
    });
    router.push("/login");
  };

  if (loading) {
    return (
      <div style={{ maxWidth: "800px", margin: "100px auto", padding: "20px" }}>
        <p>Loading...</p>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  return (
    <div style={{ maxWidth: "800px", margin: "100px auto", padding: "20px" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "40px",
        }}
      >
        <h1>ACME Dashboard</h1>
        <button
          onClick={() => void handleLogout()}
          data-testid="acme-logout-button"
          style={{
            padding: "8px 16px",
            background: "#666",
            color: "white",
            border: "none",
            borderRadius: "4px",
            cursor: "pointer",
          }}
        >
          Logout
        </button>
      </div>

      <div
        data-testid="acme-dashboard-content"
        style={{
          padding: "20px",
          background: "#f5f5f5",
          borderRadius: "8px",
        }}
      >
        <h2>Welcome, {user.name}!</h2>
        <p>
          <strong>Email:</strong> {user.email}
        </p>
        <p>
          <strong>User ID:</strong> {user.id}
        </p>
        <p>
          <strong>Bonus storage:</strong>{" "}
          <span data-testid="acme-bonus-storage">{storageBonusMb} MB</span>
        </p>

        <div style={{ marginTop: "20px" }}>
          <a
            href="/purchase"
            data-testid="purchase-link"
            style={{
              display: "inline-block",
              padding: "10px 20px",
              background: "#0070f3",
              color: "white",
              textDecoration: "none",
              borderRadius: "4px",
            }}
          >
            View Plans & Purchase
          </a>
        </div>
      </div>

      <div style={{ marginTop: "40px" }}>
        <h3>Refer & Earn</h3>
        <div
          id="refref-widget"
          data-testid="refref-widget-container"
          style={{
            marginTop: "20px",
            padding: "20px",
            background: "white",
            borderRadius: "8px",
            border: "1px solid #ddd",
          }}
        >
          {/* RefRef widget will be rendered here */}
        </div>
      </div>

      {/* RefRef Widget Script */}
      <Script
        src={refrefConfig.widgetScriptUrl}
        strategy="afterInteractive"
        onLoad={() => void initRefRefWidget()}
      />
    </div>
  );
}
