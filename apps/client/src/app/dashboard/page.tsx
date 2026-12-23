"use client";

import {
  decodeAuthToken,
  getApplicationRoles,
  useAuthStore,
} from "@/store/auth";

export default function DashboardPage() {
  const user = useAuthStore((state) => state.user);
  const token = useAuthStore((state) => state.token);
  const roles = token
    ? getApplicationRoles(decodeAuthToken(token))
    : (user?.roles ?? (user?.role ? [user.role] : []));

  return (
    <>
      <div style={{ padding: "2rem", maxWidth: "1200px", margin: "0 auto" }}>
        <h1>Dashboard</h1>
        {user && (
          <div
            style={{
              background: "#f8f9fa",
              padding: "1.5rem",
              borderRadius: "8px",
              marginBottom: "2rem",
              border: "1px solid #dee2e6",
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
              <strong>Roles:</strong>{" "}
              {roles.length > 0 ? (
                <span
                  style={{
                    background: "#007bff",
                    color: "white",
                    padding: "0.25rem 0.75rem",
                    borderRadius: "4px",
                    textTransform: "capitalize",
                  }}
                >
                  {roles.join(", ")}
                </span>
              ) : (
                "No application roles"
              )}
            </p>
          </div>
        )}

        <div>
          <h2>Quick Access</h2>
          <p>Use the navigation menu above to access:</p>
          <ul style={{ lineHeight: "1.8" }}>
            <li>
              <strong>Student Profile:</strong> View and manage your personal
              information
            </li>
            <li>
              <strong>Enrollment:</strong> View your enrolled courses and manage
              registrations
            </li>
            <li>
              <strong>Grades:</strong> Check your course grades and academic
              performance
            </li>
          </ul>
        </div>
      </div>
    </>
  );
}
