import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Members } from "./Members";

afterEach(() => vi.unstubAllGlobals());

it("keeps the newest role when an older reload answers last", async () => {
  const member = {
    accountId: "1",
    name: "Ana",
    email: "ana@example.com",
    kind: "author",
  };
  const answer = (role: string) =>
    new Response(JSON.stringify([{ ...member, role }]));
  const reloads: ((role: string) => void)[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        return Promise.resolve(new Response("{}"));
      }
      if (url === "/api/people") {
        return Promise.resolve(new Response("[]"));
      }
      return new Promise<Response>((resolve) =>
        reloads.push((role) => resolve(answer(role)))
      );
    })
  );
  const settle = () => act(() => new Promise((done) => setTimeout(done, 0)));

  render(<Members project="shop" canManage />);
  fireEvent.click(screen.getByRole("button", { name: "Members" }));
  reloads[0]?.("author");
  const role = await screen.findByLabelText<HTMLSelectElement>("Role for Ana");

  fireEvent.change(role, { target: { value: "viewer" } });
  await settle();
  fireEvent.change(role, { target: { value: "author" } });
  await settle();
  expect(reloads).toHaveLength(3);

  reloads[2]?.("author");
  await settle();
  reloads[1]?.("viewer");
  await settle();
  expect(role.value).toBe("author");
});
