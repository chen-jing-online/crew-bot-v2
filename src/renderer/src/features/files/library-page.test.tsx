import {
  applyLibraryFolderAction,
  type LibraryFolder,
  type LibraryFolderAction,
  type LibraryFoldersSnapshot,
} from "@crewbot/contracts/ipc";
import { Toaster } from "@crewbot/ui";
import type { AgentProfile } from "@crewbot/ui/data";
import type { StoredFileRow } from "@crewbot/ui/features/files/files-view";
import { LibraryPage } from "@crewbot/ui/features/files/LibraryPage";
import { fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { FILES_AGENTS, FILES_NOW, FILES_ROWS } from "../../../stories/files-fixtures";

function sampleRow(index: number): StoredFileRow {
  const row = FILES_ROWS[index];
  if (!row) throw new Error(`Missing fixture row ${index}`);
  return row;
}

function makeExtraAgents(count: number): AgentProfile[] {
  const base = FILES_AGENTS[0];
  if (!base) throw new Error("Missing base agent fixture");
  return Array.from({ length: count }, (_, index) => ({
    ...base,
    id: `extra-agent-${index + 1}`,
    name: `Team ${index + 1}`,
    avatarSeed: `team-seed-${index + 1}`,
  }));
}

describe("LibraryPage L-1 toolbar, agent picker, and type filters", () => {
  it("renders top bar with search placeholder and no add-file button, and searches by filename or assistant name", async () => {
    render(() => (
      <LibraryPage
        files={FILES_ROWS}
        agents={FILES_AGENTS}
        now={FILES_NOW}
        canDelete={true}
        onOpen={vi.fn()}
        onAction={vi.fn()}
        onSaveFiles={vi.fn(async () => 0)}
        onDeleteFiles={vi.fn(async () => 0)}
      />
    ));

    expect(screen.getByRole("heading", { name: "Library" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add file/i })).toBeNull();

    const search = screen.getByPlaceholderText("Search file name or assistant");
    fireEvent.input(search, { target: { value: "Research" } });

    await waitFor(() => {
      expect(screen.getByText("pricing-sources.pdf")).toBeInTheDocument();
      expect(screen.queryByText("release-notes-v4.md")).toBeNull();
    });
  });

  it("filters files via the assistant dropdown popover and shows search when more than 8 assistants exist", async () => {
    const removedFile: StoredFileRow = {
      ...sampleRow(0),
      id: "removed-file-1",
      name: "retired-notes.md",
      agentId: "retired-agent",
    };
    const manyAgents = [...FILES_AGENTS, ...makeExtraAgents(7)];

    render(() => (
      <LibraryPage
        files={[...FILES_ROWS, removedFile]}
        agents={manyAgents}
        now={FILES_NOW}
        canDelete={true}
        onOpen={vi.fn()}
        onAction={vi.fn()}
      />
    ));

    const trigger = screen.getByRole("button", { name: "Filter by assistant" });
    expect(trigger).toHaveTextContent("All assistants");
    fireEvent.click(trigger);

    const popover = await screen.findByRole("dialog", { name: "Filter by assistant" });
    const agentSearch = within(popover).getByPlaceholderText("Search assistants");
    expect(agentSearch).toBeInTheDocument();

    fireEvent.input(agentSearch, { target: { value: "Research" } });
    const researchOption = await within(popover).findByRole("button", { name: /^Research/ });
    fireEvent.click(researchOption);

    await waitFor(() => {
      expect(trigger).toHaveTextContent("Research");
      expect(screen.getByText("pricing-sources.pdf")).toBeInTheDocument();
      expect(screen.queryByText("release-notes-v4.md")).toBeNull();
    });

    fireEvent.click(trigger);
    const reopened = await screen.findByRole("dialog", { name: "Filter by assistant" });
    const removedOption = within(reopened).getByRole("button", { name: /Deleted agents/ });
    fireEvent.click(removedOption);

    await waitFor(() => {
      expect(screen.getByText("retired-notes.md")).toBeInTheDocument();
      expect(screen.queryByText("pricing-sources.pdf")).toBeNull();
    });
  });

  it("disables zero-count type filter chips, toggles active chip, and switches between grid and list views", async () => {
    const imageOnly: StoredFileRow[] = [sampleRow(1)];
    render(() => (
      <LibraryPage
        files={imageOnly}
        agents={FILES_AGENTS}
        now={FILES_NOW}
        canDelete={true}
        onOpen={vi.fn()}
        onAction={vi.fn()}
        onSaveFiles={vi.fn(async () => 0)}
        onDeleteFiles={vi.fn(async () => 0)}
      />
    ));

    const allChip = screen.getByRole("button", { name: "All" });
    const imagesChip = screen.getByRole("button", { name: "Images" });
    const docsChip = screen.getByRole("button", { name: "Documents" });

    expect(allChip).toHaveTextContent(/^All$/);
    expect(imagesChip).toHaveTextContent(/^Images$/);
    expect(docsChip).toHaveTextContent(/^Documents$/);
    const typeFilterBar = allChip.closest("fieldset");
    expect(typeFilterBar).not.toBeNull();
    if (typeFilterBar) {
      for (const chip of within(typeFilterBar).getAllByRole("button")) {
        expect(chip.textContent).not.toMatch(/\d/);
      }
    }

    expect(allChip).toHaveAttribute("aria-pressed", "true");
    expect(imagesChip).not.toBeDisabled();
    expect(docsChip).toBeDisabled();

    fireEvent.click(imagesChip);
    await waitFor(() => {
      expect(imagesChip).toHaveAttribute("aria-pressed", "true");
    });

    fireEvent.click(screen.getByRole("tab", { name: "List" }));
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "List" })).toHaveAttribute("aria-selected", "true");
    });

    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    expect(await screen.findByRole("button", { name: "Select all" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
  });
});

const TEST_FOLDERS: LibraryFolder[] = [
  { id: "folder-campaign", agentId: "chief", name: "Autumn campaign" },
  { id: "folder-campaign-images", agentId: "chief", name: "Images", parentId: "folder-campaign" },
  { id: "folder-launch", agentId: "chief", name: "Launch" },
  { id: "folder-interviews", agentId: "research", name: "Interviews" },
];

const TEST_SNAPSHOT: LibraryFoldersSnapshot = {
  revision: 1,
  folders: TEST_FOLDERS,
  placement: {
    [sampleRow(1).id]: "folder-campaign-images",
    [sampleRow(3).id]: "folder-interviews",
  },
};

const TEST_AGENT_IDS = new Set(FILES_AGENTS.map((agent) => agent.id));
const TEST_FILE_AGENTS = new Map(FILES_ROWS.map((file) => [file.id, file.agentId] as const));

function renderWithFolders(onActionSpy?: (action: LibraryFolderAction) => void) {
  const [folders, setFolders] = createSignal(TEST_SNAPSHOT);
  const handleFolderAction = (action: LibraryFolderAction) => {
    onActionSpy?.(action);
    setFolders((current) =>
      applyLibraryFolderAction(current, action, {
        agentIds: TEST_AGENT_IDS,
        fileAgent: (fileId) => TEST_FILE_AGENTS.get(fileId),
      }),
    );
  };
  return render(() => (
    <>
      <LibraryPage
        files={FILES_ROWS}
        agents={FILES_AGENTS}
        now={FILES_NOW}
        canDelete={true}
        folders={folders()}
        onFolderAction={handleFolderAction}
        onOpen={vi.fn()}
        onAction={vi.fn()}
        onSaveFiles={vi.fn(async () => 0)}
        onDeleteFiles={vi.fn(async () => 0)}
      />
      <Toaster />
    </>
  ));
}

describe("LibraryPage L-2 folder cards, breadcrumbs, and drag-to-folder", () => {
  it("removes the legacy 3-tab row and renders folder cards with breadcrumbs and inline rename", async () => {
    const actions: LibraryFolderAction[] = [];
    renderWithFolders((action) => actions.push(action));

    expect(screen.queryByRole("tab", { name: "All" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Folders" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Deleted assistants" })).toBeNull();

    const chiefList = screen.getByRole("list", { name: "Folders of Chief" });
    const researchList = screen.getByRole("list", { name: "Folders of Research" });
    expect(within(chiefList).getByRole("button", { name: /^Autumn campaign/ })).toBeInTheDocument();
    expect(within(researchList).getByRole("button", { name: /^Interviews/ })).toBeInTheDocument();

    fireEvent.click(within(chiefList).getByRole("button", { name: /^Autumn campaign/ }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Autumn campaign/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "All files" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "New folder" })).toBeInTheDocument();
    });
    const nestedList = screen.getByRole("list", { name: "Folders of Chief" });
    expect(within(nestedList).getByRole("button", { name: /^Images/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    const nameInput = await screen.findByLabelText("Folder name");
    fireEvent.input(nameInput, { target: { value: "Press kit" } });
    fireEvent.keyDown(nameInput, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Press kit/ })).toBeInTheDocument();
    });
    expect(actions.some((action) => action.type === "rename" && action.name === "Press kit")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "All files" }));
    await waitFor(() => {
      expect(screen.getByRole("list", { name: "Folders of Research" })).toBeInTheDocument();
    });
  });

  it("moves a file into a folder card via pointer drag and supports folder delete with Undo", async () => {
    const actions: LibraryFolderAction[] = [];
    renderWithFolders((action) => actions.push(action));

    const chiefList = screen.getByRole("list", { name: "Folders of Chief" });
    const launchCardButton = within(chiefList).getByRole("button", { name: /^Launch/ });
    const releaseNotesButton = screen.getByRole("button", { name: /^release-notes-v4\.md/ });

    const originalElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = () => launchCardButton;
    try {
      fireEvent.pointerDown(releaseNotesButton, { button: 0, pointerType: "mouse", clientX: 100, clientY: 200 });
      fireEvent.pointerMove(window, { button: 0, pointerType: "mouse", clientX: 140, clientY: 120 });
      fireEvent.pointerUp(window, { button: 0, pointerType: "mouse", clientX: 140, clientY: 120 });
    } finally {
      document.elementFromPoint = originalElementFromPoint;
    }

    await waitFor(() => {
      expect(
        actions.some(
          (action) =>
            action.type === "place" && action.folderId === "folder-launch" && action.fileIds.includes(sampleRow(0).id),
        ),
      ).toBe(true);
    });

    // Simulate the trailing click after pointerup that drag swallows, then open the folder menu.
    fireEvent.click(releaseNotesButton);
    const moreActions = screen.getByRole("button", { name: "More actions for Launch" });
    fireEvent.pointerDown(moreActions, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(moreActions, { button: 0, pointerType: "mouse" });
    fireEvent.click(moreActions);
    const deleteItem = await screen.findByRole("menuitem", { name: "Delete folder" });
    fireEvent.pointerDown(deleteItem, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(deleteItem, { button: 0, pointerType: "mouse" });
    fireEvent.click(deleteItem);

    await waitFor(() => {
      expect(within(chiefList).queryByRole("button", { name: /^Launch/ })).toBeNull();
    });
    const undoButton = await screen.findByRole("button", { name: "Undo" });
    fireEvent.click(undoButton);

    await waitFor(() => {
      expect(within(chiefList).getByRole("button", { name: /^Launch/ })).toBeInTheDocument();
    });
  });
});

describe("LibraryPage L-3 file cards, time groups, and empty states", () => {
  it("groups grid cards by Today, This week, and Earlier when sorted by newest, and flattens on other sorts", async () => {
    renderWithFolders();

    expect(screen.getByRole("heading", { level: 3, name: "Today" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "This week" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Earlier" })).toBeInTheDocument();

    const releaseTile = screen.getByRole("button", { name: /^release-notes-v4\.md/ });
    expect(releaseTile).toHaveTextContent(/18 KB · /);

    const sortTrigger = screen.getByRole("button", { name: "Sort files" });
    fireEvent.pointerDown(sortTrigger, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(sortTrigger, { button: 0, pointerType: "mouse" });
    fireEvent.click(sortTrigger);

    const largestItem = await screen.findByRole("menuitem", { name: "Largest" });
    fireEvent.pointerDown(largestItem, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(largestItem, { button: 0, pointerType: "mouse" });
    fireEvent.click(largestItem);

    await waitFor(() => {
      expect(screen.queryByRole("heading", { level: 3, name: "Today" })).toBeNull();
      expect(screen.queryByRole("heading", { level: 3, name: "This week" })).toBeNull();
      expect(screen.queryByRole("heading", { level: 3, name: "Earlier" })).toBeNull();
    });
  });

  it("shows centered empty state with Clear filters button when search or assistant filter yields no files", async () => {
    const [extra] = makeExtraAgents(1);
    if (!extra) throw new Error("Missing generated extra agent");
    const emptyAgent: AgentProfile = {
      ...extra,
      id: "empty-agent",
      name: "ArchiveBot",
      avatarSeed: "archive-seed",
    };

    render(() => (
      <LibraryPage
        files={FILES_ROWS}
        agents={[...FILES_AGENTS, emptyAgent]}
        now={FILES_NOW}
        canDelete={true}
        onOpen={vi.fn()}
        onAction={vi.fn()}
      />
    ));

    const search = screen.getByPlaceholderText("Search file name or assistant");
    fireEvent.input(search, { target: { value: "definitely-no-match-xyz" } });

    expect(await screen.findByText("No matching files")).toBeInTheDocument();
    const clearButton = screen.getByRole("button", { name: "Clear filters" });
    fireEvent.click(clearButton);

    await waitFor(() => {
      expect(screen.getByText("release-notes-v4.md")).toBeInTheDocument();
    });

    const picker = screen.getByRole("button", { name: "Filter by assistant" });
    fireEvent.click(picker);
    const popover = await screen.findByRole("dialog", { name: "Filter by assistant" });
    fireEvent.click(within(popover).getByRole("button", { name: /^ArchiveBot/ }));

    expect(await screen.findByText("No files in library yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() => {
      expect(screen.getByText("release-notes-v4.md")).toBeInTheDocument();
    });
  });
});
