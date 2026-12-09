import { DropdownMenu } from "@crewbot/ui";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

async function clickElement(element: HTMLElement): Promise<void> {
  await fireEvent.pointerDown(element, { button: 0, pointerType: "mouse" });
  await fireEvent.pointerUp(element, { button: 0, pointerType: "mouse" });
  await fireEvent.click(element);
}

describe("Controlled DropdownMenu onSelectAfterClose", () => {
  afterEach(() => {
    cleanup();
  });

  it("fires onSelectAfterClose once and closes when a controlled owner accepts closing", async () => {
    const onSelect = vi.fn();

    function Harness() {
      const [open, setOpen] = createSignal(false);
      return (
        <DropdownMenu.Root open={open()} onOpenChange={setOpen}>
          <DropdownMenu.Trigger type="button">Open menu</DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content aria-label="Controlled menu">
              <DropdownMenu.Item onSelectAfterClose={onSelect}>
                <span>Settings</span>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      );
    }

    render(() => <Harness />);

    await clickElement(screen.getByRole("button", { name: "Open menu" }));
    const menu = await screen.findByRole("menu", { name: "Open menu" });
    await clickElement(within(menu).getByRole("menuitem", { name: "Settings" }));

    await waitFor(() => expect(onSelect).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Open menu" })).toBeNull());
  });

  it("does not fire onSelectAfterClose when a controlled owner declines closing", async () => {
    const onSelect = vi.fn();

    function Harness() {
      const [open] = createSignal(true);
      return (
        <DropdownMenu.Root open={open()} onOpenChange={() => undefined}>
          <DropdownMenu.Trigger type="button">Locked menu</DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content aria-label="Locked controlled menu">
              <DropdownMenu.Item onSelectAfterClose={onSelect}>
                <span>Action</span>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      );
    }

    render(() => <Harness />);

    const menu = await screen.findByRole("menu", { name: "Locked menu" });
    await clickElement(within(menu).getByRole("menuitem", { name: "Action" }));

    await Promise.resolve();
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("menu", { name: "Locked menu" })).toBeInTheDocument();
  });

  it("fires onSelectAfterClose for a submenu item inside a controlled DropdownMenu", async () => {
    const onSelectSub = vi.fn();

    function Harness() {
      const [open, setOpen] = createSignal(false);
      return (
        <DropdownMenu.Root open={open()} onOpenChange={setOpen}>
          <DropdownMenu.Trigger type="button">Open root</DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content aria-label="Controlled root menu">
              <DropdownMenu.Sub>
                <DropdownMenu.SubTrigger>Language</DropdownMenu.SubTrigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.SubContent>
                    <DropdownMenu.Item onSelectAfterClose={onSelectSub}>
                      <span>English</span>
                    </DropdownMenu.Item>
                  </DropdownMenu.SubContent>
                </DropdownMenu.Portal>
              </DropdownMenu.Sub>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      );
    }

    render(() => <Harness />);

    await clickElement(screen.getByRole("button", { name: "Open root" }));
    const rootMenu = await screen.findByRole("menu", { name: "Open root" });
    const subTrigger = within(rootMenu).getByRole("menuitem", { name: "Language" });
    await fireEvent.pointerMove(subTrigger, { pointerType: "mouse" });
    await clickElement(subTrigger);

    const subItem = await screen.findByRole("menuitem", { name: "English" });
    await clickElement(subItem);

    await waitFor(() => expect(onSelectSub).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Open root" })).toBeNull());
  });
});
