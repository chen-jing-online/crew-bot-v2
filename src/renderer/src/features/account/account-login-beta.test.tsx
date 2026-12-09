import type { CentralAuthState } from "@crewbot/contracts/ipc";
import { AccountLogin, type AccountLoginBeta } from "@crewbot/ui/features/account/AccountLogin";
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";

const SIGNED_OUT: CentralAuthState = { status: "signed_out" };

function input(id: string): HTMLInputElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLInputElement)) throw new Error(`No input #${id}`);
  return element;
}

function form(): HTMLFormElement {
  const element = document.querySelector("form");
  if (!(element instanceof HTMLFormElement)) throw new Error("No form");
  return element;
}

function beta(): AccountLoginBeta {
  return {
    onRequestCode: vi.fn(async () => undefined),
    onSignInWithPassword: vi.fn(async () => undefined),
    onResetPassword: vi.fn(async () => undefined),
  };
}

function screenWith(state: CentralAuthState, school?: AccountLoginBeta, onSelectLanguage?: (language: string) => void) {
  return render(() => (
    <AccountLogin
      variant="dev"
      state={state}
      onRetry={async () => undefined}
      onRequestEmailCode={async () => undefined}
      onVerifyEmailCode={async () => undefined}
      onReset={async () => undefined}
      productName="crew bot"
      beta={school}
      onSelectLanguage={onSelectLanguage}
    />
  ));
}

describe("AccountLogin C-6 desktop auth flow", () => {
  it("renders Welcome to crew bot without legacy wordmark", () => {
    const { container } = screenWith(SIGNED_OUT, beta());
    expect(screen.getByRole("heading", { name: "Welcome to crew bot" })).toBeInTheDocument();
    expect(container.textContent).not.toContain(["Open", "Bot"].join(""));
  });

  it("is the email-code sign-in alone without the beta", () => {
    screenWith(SIGNED_OUT);
    expect(screen.queryByRole("tab", { name: "Password" })).toBeNull();
    expect(screen.queryByLabelText(/Invite code/i)).toBeNull();
  });

  it("collapses invite code by default and sends it after expanding", async () => {
    const school = beta();
    screenWith(SIGNED_OUT, school);
    expect(screen.queryByLabelText(/Invite code/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /New user\? Enter invite code/i }));
    await waitFor(() => expect(screen.getByLabelText(/Invite code/i)).toBeInTheDocument());
    fireEvent.input(input("account-email"), {
      target: { value: "new@example.com" },
    });
    fireEvent.input(input("account-invite"), {
      target: { value: "INVITE-2026" },
    });
    fireEvent.submit(form());
    await waitFor(() => expect(school.onRequestCode).toHaveBeenCalledWith("new@example.com", "INVITE-2026", "auth"));
  });

  it("auto-expands invite input when server requires invite code", () => {
    screenWith(
      {
        status: "error",
        issue: { code: "invite_code_required", message: "An invite code is required to register a new account." },
      },
      beta(),
    );
    expect(screen.getByLabelText(/Invite code/i)).toBeInTheDocument();
    expect(screen.getByText("A new email needs an invite code to sign up.")).toBeInTheDocument();
  });

  it("toggles password visibility and validates password length", async () => {
    const school = beta();
    screenWith(SIGNED_OUT, school);
    fireEvent.click(screen.getByRole("tab", { name: "Password" }));
    await waitFor(() => expect(document.getElementById("account-password")).not.toBeNull());
    fireEvent.input(input("account-email"), {
      target: { value: "name@example.com" },
    });
    const field = input("account-password");
    expect(field.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: /Show password/i }));
    await waitFor(() => expect(field.type).toBe("text"));
    fireEvent.input(field, { target: { value: "short" } });
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
    fireEvent.input(field, { target: { value: "long enough" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(school.onSignInWithPassword).toHaveBeenCalledWith("name@example.com", "long enough"));
  });

  it("switches language via the top-right dropdown", async () => {
    const onSelectLanguage = vi.fn();
    screenWith(SIGNED_OUT, beta(), onSelectLanguage);
    const trigger = screen.getByRole("button", { name: /Change language/i });
    await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
    const zhItem = await screen.findByText("简体中文");
    await fireEvent.pointerUp(zhItem, { button: 0, pointerType: "mouse" });
    await waitFor(() => expect(onSelectLanguage).toHaveBeenCalledWith("zh"));
  });

  it("shows 4-4 OTP inputs and separator on code_sent error", () => {
    screenWith(
      {
        status: "code_sent",
        challengeId: "ch-1",
        email: "name@example.com",
        expiresAt: Date.now() + 600_000,
        resendAvailableAt: Date.now(),
        issue: { code: "invalid_sign_in_code", message: "Wrong code" },
      },
      beta(),
    );
    expect(screen.getByText("–")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("shows breathing connecting state when loading and clean error card when unavailable", () => {
    const { unmount } = screenWith({ status: "loading" }, beta());
    expect(screen.getByRole("status")).toBeInTheDocument();
    unmount();

    screenWith(
      {
        status: "error",
        issue: { code: "auth_api_unavailable", message: "Auth offline" },
      },
      beta(),
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("shows email validation error without shake animation and supports password reset mode", async () => {
    const school = beta();
    screenWith(SIGNED_OUT, school);
    fireEvent.input(input("account-email"), { target: { value: "not-an-email" } });
    fireEvent.submit(form());
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(input("account-email")).toHaveAttribute("aria-invalid", "true");
    expect(input("account-email").classList.contains("is-shaking")).toBe(false);

    fireEvent.click(screen.getByRole("tab", { name: "Password" }));
    const forgotButton = await screen.findByRole("button", { name: /Forgot password\?/i });
    fireEvent.click(forgotButton);
    await waitFor(() => expect(screen.getByRole("button", { name: /Back to password/i })).toBeInTheDocument());
    fireEvent.input(input("account-email"), { target: { value: "name@example.com" } });
    fireEvent.submit(form());
    await waitFor(() =>
      expect(school.onRequestCode).toHaveBeenCalledWith("name@example.com", undefined, "reset_password"),
    );
  });
});
