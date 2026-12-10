import { act } from "react";
import { createRoot } from "react-dom/client";
import DocsRoute from "./DocsRoute";

jest.mock("./DocsApp", () => {
  throw new Error("Documentation chunk unavailable");
});

test("a failed documentation import offers a page reload", async () => {
  const container = document.createElement("div");
  const root = createRoot(container, { onCaughtError: jest.fn() });
  const previousActEnvironment = window.IS_REACT_ACT_ENVIRONMENT;
  window.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    // The test calls React DOM's root.render directly.
    // eslint-disable-next-line testing-library/no-unnecessary-act
    await act(async () => {
      root.render(<DocsRoute />);
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("The documentation could not load.");
    expect(container.querySelector("button")?.textContent).toBe("Reload page");
  } finally {
    await act(async () => root.unmount());
    window.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  }
});
