// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryCardActions } from "@/components/memories/memory-card-actions";

const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: mockRefresh,
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe("MemoryCardActions confirmation dialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("opens a confirmation dialog before deleting and prevents duplicate submissions", async () => {
    let resolveDelete!: (value: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveDelete = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryCardActions
        memoryId="11111111-1111-4111-8111-111111111111"
        memoryTitle="Trip to Bengaluru"
      />,
    );

    expect(screen.queryByText("Delete this memory?")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /delete/i }));

    expect(screen.getByText("Delete this memory?")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    const confirmBtn = screen.getByRole("button", { name: /confirm delete/i });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/memories/11111111-1111-4111-8111-111111111111",
      { method: "DELETE" },
    );

    resolveDelete(
      new Response(
        JSON.stringify({ deletedId: "11111111-1111-4111-8111-111111111111" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    await waitFor(() => {
      expect(mockRefresh).toHaveBeenCalledTimes(1);
    });
  });

  it("shows an error alert inside the dialog when deletion fails", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Memory not found." }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryCardActions
        memoryId="11111111-1111-4111-8111-111111111111"
        memoryTitle="Missing Memory"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Memory not found.",
      );
    });
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});
