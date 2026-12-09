import type {
  AvatarImageInput,
  CentralAuthUser,
  PasswordCodeChallenge,
  SetPasswordInput,
} from "@crewbot/contracts/ipc";
import { LOCAL_ACCOUNT_EMAIL } from "@crewbot/contracts/personal-local-mode";
import { SettingsProfileTab } from "@crewbot/ui/features/settings/SettingsProfileTab";
import { type AccountSession, createSettingsProfileStore } from "@crewbot/ui/features/settings/stores/profile-store";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";

interface RenderProfileOptions {
  account: CentralAuthUser;
  sessions?: AccountSession[];
  onRequestPasswordCode?: () => Promise<PasswordCodeChallenge>;
  onSetPassword?: (input: SetPasswordInput) => Promise<void>;
  onSignOut?: () => Promise<void>;
}

function renderProfile(options: RenderProfileOptions) {
  const [account, setAccount] = createSignal<CentralAuthUser>(options.account);
  const [sessions, setSessions] = createSignal<AccountSession[]>(options.sessions ?? []);

  const onUpdateAccountName = vi.fn(async (name: string) => {
    setAccount((prev) => ({ ...prev, name }));
  });
  const onUpdateAccountAvatar = vi.fn(async (image: AvatarImageInput | null) => {
    setAccount((prev) => ({
      ...prev,
      avatarUrl: image ? "crewbot-avatar://user/local?v=test1" : null,
    }));
  });
  const processAvatarFile = vi.fn(
    async (): Promise<AvatarImageInput> => ({
      mimeType: "image/png",
      bytes: new Uint8Array([137, 80, 78, 71]),
    }),
  );
  const onListAccountSessions = options.sessions !== undefined ? vi.fn(async () => sessions()) : undefined;
  const onRevokeAccountSession = vi.fn(async (sessionId: string) => {
    setSessions((prev) => prev.filter((item) => item.sessionId !== sessionId));
  });

  const view = render(() => {
    const store = createSettingsProfileStore(
      {
        open: true,
        get account() {
          return account();
        },
        onUpdateAccountName,
        onUpdateAccountAvatar,
        processAvatarFile,
        ...(onListAccountSessions ? { onListAccountSessions, onRevokeAccountSession } : {}),
      },
      () => true,
    );

    return (
      <StaticI18nProvider locale="zh">
        <SettingsProfileTab
          store={store}
          account={account()}
          canListSessions={Boolean(onListAccountSessions)}
          canRevokeSession={Boolean(onListAccountSessions)}
          onRequestPasswordCode={options.onRequestPasswordCode}
          onSetPassword={options.onSetPassword}
          onSignOut={options.onSignOut}
        />
      </StaticI18nProvider>
    );
  });

  return {
    ...view,
    setAccount,
    onUpdateAccountName,
    onUpdateAccountAvatar,
    processAvatarFile,
    onListAccountSessions,
    onRevokeAccountSession,
  };
}

describe("SettingsProfileTab (P-5 account center)", () => {
  afterEach(() => {
    cleanup();
  });

  it("supports 2-character Chinese name editing and avatar updates in local mode while hiding cloud blocks", async () => {
    const onSignOut = vi.fn(async () => undefined);
    const { onUpdateAccountName, onUpdateAccountAvatar, processAvatarFile } = renderProfile({
      account: {
        id: "local-1",
        email: LOCAL_ACCOUNT_EMAIL,
        name: "初始名",
        avatarUrl: null,
      },
      sessions: [
        {
          sessionId: "s-1",
          name: "Windows · crew bot",
          kind: "desktop",
          current: true,
          connectedAt: Date.now() - 60_000,
          lastActiveAt: Date.now(),
        },
      ],
      onSetPassword: vi.fn(async () => undefined),
      onSignOut,
    });

    expect(screen.getByText("本机账号")).toBeInTheDocument();
    expect(screen.getByText("当前是本机模式")).toBeInTheDocument();
    expect(screen.queryByText("登录邮箱")).toBeNull();
    expect(screen.queryByText("登录密码")).toBeNull();
    expect(screen.queryByText("登录设备")).toBeNull();
    expect(screen.queryByRole("button", { name: "退出登录" })).toBeNull();

    const saveButton = screen.getByRole("button", { name: "保存" });
    expect(saveButton).toBeDisabled();

    const nameInput = screen.getByLabelText("显示名称");
    await fireEvent.input(nameInput, { target: { value: "林晓" } });
    expect(saveButton).not.toBeDisabled();

    await fireEvent.click(saveButton);
    await waitFor(() => {
      expect(onUpdateAccountName).toHaveBeenCalledWith("林晓");
      expect(screen.getByRole("status")).toHaveTextContent("已保存");
    });

    const uploadInput = screen.getByLabelText("上传头像");
    const fakeFile = new File([new Uint8Array([1, 2, 3])], "avatar.png", { type: "image/png" });
    await fireEvent.change(uploadInput, { target: { files: [fakeFile] } });

    await waitFor(() => {
      expect(processAvatarFile).toHaveBeenCalledWith(fakeFile);
      expect(onUpdateAccountAvatar).toHaveBeenCalledWith({
        mimeType: "image/png",
        bytes: new Uint8Array([137, 80, 78, 71]),
      });
    });

    const removeButton = await screen.findByRole("button", { name: "移除" });
    await waitFor(() => {
      expect(removeButton).not.toBeDisabled();
    });
    await fireEvent.click(removeButton);
    await waitFor(() => {
      expect(onUpdateAccountAvatar).toHaveBeenLastCalledWith(null);
    });
  });

  it("collapses password fields by default and supports both current-password and 8-char email-code verification when hasPassword=true", async () => {
    const onRequestPasswordCode = vi.fn(
      async (): Promise<PasswordCodeChallenge> => ({
        challengeId: "ch-pw-1",
        expiresAt: Date.now() + 600_000,
        resendAt: Date.now() + 60_000,
      }),
    );
    const onSetPassword = vi.fn(async () => undefined);

    renderProfile({
      account: {
        id: "user-lin",
        email: "lin@example.com",
        name: "林晓",
        avatarUrl: null,
        hasPassword: true,
      },
      onRequestPasswordCode,
      onSetPassword,
    });

    // Collapsed by default: no password inputs in DOM.
    expect(screen.queryByLabelText("当前密码")).toBeNull();
    expect(screen.queryByLabelText("新密码")).toBeNull();

    await fireEvent.click(screen.getByRole("button", { name: "修改密码" }));

    expect(screen.getByRole("tab", { name: "用当前密码验证" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "用邮箱验证码验证" })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByText("改好后保留这台设备的登录，其他设备会被下线。")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();

    const currentInput = screen.getByLabelText("当前密码");
    const newInput = screen.getByLabelText("新密码");
    const confirmInput = screen.getByLabelText("再输一次");
    const submitButton = screen.getByRole("button", { name: "验证并保存" });
    expect(submitButton).toBeDisabled();

    // Rejects short password and same-as-current password.
    await fireEvent.input(currentInput, { target: { value: "old-secret-1" } });
    await fireEvent.input(newInput, { target: { value: "short" } });
    expect(screen.getByRole("alert")).toHaveTextContent("密码至少 8 位");
    expect(submitButton).toBeDisabled();

    await fireEvent.input(newInput, { target: { value: "old-secret-1" } });
    await fireEvent.input(confirmInput, { target: { value: "old-secret-1" } });
    expect(screen.getByRole("alert")).toHaveTextContent("新密码不能与当前密码相同");
    expect(submitButton).toBeDisabled();

    // Valid current-password submission saves and collapses.
    await fireEvent.input(newInput, { target: { value: "new-secret-2" } });
    await fireEvent.input(confirmInput, { target: { value: "new-secret-2" } });
    expect(submitButton).not.toBeDisabled();

    await fireEvent.click(submitButton);
    await waitFor(() => {
      expect(onSetPassword).toHaveBeenCalledWith({
        currentPassword: "old-secret-1",
        newPassword: "new-secret-2",
      });
      expect(screen.getByRole("status")).toHaveTextContent("密码已更新");
    });
    expect(screen.queryByLabelText("新密码")).toBeNull();

    // Re-open and switch to 8-character email code verification.
    await fireEvent.click(screen.getByRole("button", { name: "修改密码" }));
    await fireEvent.click(screen.getByRole("tab", { name: "用邮箱验证码验证" }));

    const sendCodeBtn = screen.getByRole("button", { name: "获取验证码" });
    await fireEvent.click(sendCodeBtn);
    await waitFor(() => {
      expect(onRequestPasswordCode).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/验证码已发到 l•••@example\.com/u)).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /重新发送 \d+s/u })).toBeDisabled();

    const otpInput = screen.getByLabelText("一次性验证码");
    await fireEvent.input(otpInput, { target: { value: "k7q2-m9x4" } });
    await fireEvent.input(screen.getByLabelText("新密码"), { target: { value: "code-secret-3" } });
    await fireEvent.input(screen.getByLabelText("再输一次"), { target: { value: "code-secret-3" } });

    const codeSubmitBtn = screen.getByRole("button", { name: "验证并保存" });
    expect(codeSubmitBtn).not.toBeDisabled();
    await fireEvent.click(codeSubmitBtn);

    await waitFor(() => {
      expect(onSetPassword).toHaveBeenLastCalledWith({
        challengeId: "ch-pw-1",
        code: "K7Q2M9X4",
        newPassword: "code-secret-3",
      });
    });
  });

  it("forces email-code verification and shows Set password when hasPassword is false", async () => {
    renderProfile({
      account: {
        id: "user-nopw",
        email: "lin@example.com",
        name: "林晓",
        avatarUrl: null,
        hasPassword: false,
      },
      onRequestPasswordCode: vi.fn(async () => ({
        challengeId: "ch-2",
        expiresAt: Date.now() + 600_000,
        resendAt: Date.now() + 60_000,
      })),
      onSetPassword: vi.fn(async () => undefined),
    });

    await fireEvent.click(screen.getByRole("button", { name: "设置密码" }));
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByLabelText("当前密码")).toBeNull();
    expect(screen.getByLabelText("一次性验证码")).toBeInTheDocument();
  });

  it("renders zero table headers or sign-out buttons for a lone current device, hides empty sessions, and confirms sign-out", async () => {
    const onSignOut = vi.fn(async () => undefined);
    const singleSessionView = renderProfile({
      account: {
        id: "user-lin",
        email: "lin@example.com",
        name: "林晓",
        avatarUrl: null,
        hasPassword: true,
      },
      sessions: [
        {
          sessionId: "sess-current",
          name: "Windows · crew bot",
          kind: "desktop",
          current: true,
          connectedAt: Date.now() - 3_600_000,
          lastActiveAt: Date.now() - 10_000,
        },
      ],
      onSignOut,
    });

    await waitFor(() => {
      expect(screen.getByText("Windows · crew bot")).toBeInTheDocument();
    });
    expect(screen.getByText("当前设备")).toBeInTheDocument();
    expect(singleSessionView.container.querySelector("table")).toBeNull();
    expect(singleSessionView.container.querySelector("thead")).toBeNull();
    expect(screen.queryByRole("button", { name: "下线" })).toBeNull();

    // Sign-out requires confirmation dialog.
    await fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("退出当前账号登录？")).toBeInTheDocument();
    expect(onSignOut).not.toHaveBeenCalled();

    await fireEvent.click(within(dialog).getByRole("button", { name: "退出登录" }));
    await waitFor(() => {
      expect(onSignOut).toHaveBeenCalledTimes(1);
    });

    cleanup();

    // Empty session list hides the section completely without empty headers.
    const emptyView = renderProfile({
      account: {
        id: "user-lin",
        email: "lin@example.com",
        name: "林晓",
        avatarUrl: null,
        hasPassword: true,
      },
      sessions: [],
    });
    await waitFor(() => {
      expect(emptyView.onListAccountSessions).toHaveBeenCalledTimes(1);
      expect(screen.queryByText("登录设备")).toBeNull();
    });
    expect(emptyView.container.querySelector("table")).toBeNull();
  });
});
