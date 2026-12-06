import * as React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { subject } from "./support/subject";
import type { PageModule } from "./support/contracts";

it("runs real TSX, accessible DOM queries and user events without a Next server", async () => {
  const subjectModule: PageModule = await subject<PageModule>("test/support/harness-fixture.tsx");
  const Fixture: PageModule["default"] = subjectModule.default;
  render(<Fixture apiOrigin="http://localhost:14400" />);
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
  await user.type(screen.getByLabelText("Name"), "Synthetic user");
  await user.click(screen.getByRole("button", { name: "Submit harness" }));
  expect(screen.getByRole("status")).toHaveTextContent("Harness submitted");
});
