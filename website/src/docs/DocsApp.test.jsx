import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Routes, StaticRouter } from "react-router-dom";
import DocsApp from "./DocsApp";

function renderPage(path) {
  const template = document.createElement("template");
  template.innerHTML = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <StaticRouter location={path}>
        <Routes><Route path="/docs/*" element={<DocsApp />} /></Routes>
      </StaticRouter>
    </QueryClientProvider>
  );
  return template.content;
}

test("every documentation page in the sidebar renders and its internal links resolve", () => {
  const view = renderPage("/docs");
  const paths = Array.from(view.querySelectorAll(".nav-list a"), (a) => a.getAttribute("href"));
  expect(paths).toContain("/docs");
  const overviewTitle = view.querySelector("main h1").textContent;
  const anchors = new Map();
  const links = [];
  for (const path of paths) {
    const page = path === "/docs" ? view : renderPage(path);
    const title = page.querySelector("main h1")?.textContent;
    expect(title).toBeTruthy();
    expect(title === overviewTitle).toBe(path === "/docs");
    anchors.set(path, new Set(Array.from(page.querySelectorAll("[id]"), (el) => el.id)));
    for (const a of page.querySelectorAll("main a[href], .toc a[href]")) {
      const url = new URL(a.getAttribute("href"), "https://docs.test" + path);
      if (url.origin === "https://docs.test" && /^\/docs(?:\/|$)/.test(url.pathname)) {
        links.push({ from: path, to: url.pathname, id: decodeURIComponent(url.hash.slice(1)) });
      }
    }
  }
  const broken = links.filter(({ to, id }) => !anchors.has(to) || (id && !anchors.get(to).has(id)));
  expect(broken).toEqual([]);
});
