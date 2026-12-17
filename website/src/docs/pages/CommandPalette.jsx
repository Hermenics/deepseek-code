import { CodeBlock, Note, Toc } from "../Layout";

const TOC = [
  { id: "model", label: "What the palette is" },
  { id: "matching", label: "Matching rules" },
  { id: "keyboard", label: "Keyboard workflow" },
  { id: "ghost", label: "Suggestions and hints" },
  { id: "arguments", label: "Arguments & execution" },
  { id: "workflows", label: "Saved workflows" },
  { id: "busy", label: "Busy sessions" },
  { id: "limits", label: "Limits & accessibility" },
];

export default function CommandPalette() {
  return (
    <>
      <main className="content">
        <nav className="breadcrumb" aria-label="Breadcrumb">
          <span>Docs</span><span className="sep">/</span><span>Interface</span><span className="sep">/</span><span className="current">Command palette</span>
        </nav>

        <div className="hero">
          <h1>Command palette</h1>
          <p className="tagline">
            Find a command, fill its arguments and decide when to run it.
          </p>
        </div>

        <section id="model">
          <h2><span className="anchor">#</span>Find a command</h2>
          <p>
            Type <code className="inline">/</code> at the start of a draft to see commands next to the prompt.
            Type <code className="inline">?</code> on an empty standard prompt to see shortcuts.
            In fullscreen, <code className="inline">/help</code> opens a searchable list. Search by name or
            description, then press Enter or click to insert the command into your draft.
          </p>
          <CodeBlock lang="text">{"/m          show matching commands\n/model      press Enter to open the model selector\n/model pro  edit the argument before submitting"}</CodeBlock>
        </section>

        <section id="matching">
          <h2><span className="anchor">#</span>Matching rules</h2>
          <p>
            The menu shows one row per command, including an exact alias when you type it.
            Exact names come first, followed by names with the same prefix. If none match, the CLI searches
            descriptions for terms of three or more characters and tries fuzzy name matches. The fallback
            list contains up to eight commands.
          </p>
        </section>

        <section id="keyboard">
          <h2><span className="anchor">#</span>Keyboard workflow</h2>
          <ul>
            <li>Use Up and Down to move. Scroll or click a row in a mouse-enabled fullscreen terminal.</li>
            <li>Tab or a click fills the prompt. You can edit the text before sending.</li>
            <li>Press Esc to dismiss suggestions and keep the draft.</li>
            <li>While idle, press Enter on an exact destination such as <code className="inline">/model</code>,
              <code className="inline"> /config</code> or <code className="inline">/resume</code> to open it.</li>
          </ul>
          <Note>
            In the dropdown, Enter on a partial name, a custom command, or a destructive command first fills
            the draft. Review it and press Enter again to submit. If you dismiss the menu, Enter submits the
            typed line directly.
          </Note>
        </section>

        <section id="ghost">
          <h2><span className="anchor">#</span>Suggestions and hints</h2>
          <p>
            Argument hints show the expected syntax. With Suggested Replies enabled, a closing question can
            also trigger a reply suggestion in an empty prompt. Press Tab to insert the suggestion, then edit
            or send it with Enter. Start typing to ignore it.
          </p>
        </section>

        <section id="arguments">
          <h2><span className="anchor">#</span>Arguments and execution</h2>
          <p>
            A space ends command-name completion. Some commands offer an argument list. Select a value with
            the arrows and press Tab. For file paths, type <code className="inline">@</code> and part of a
            filename. Tab or Enter accepts a file from the open list.
          </p>
        </section>

        <section id="workflows">
          <h2><span className="anchor">#</span>Saved workflows</h2>
          <p>
            The menu includes registered workflows and custom commands from the user and active workspace.
            Use <code className="inline">/workflows</code> to inspect saved workflows. The available names can
            change when you switch projects.
          </p>
        </section>

        <section id="busy">
          <h2><span className="anchor">#</span>Busy sessions</h2>
          <p>
            During a turn, selecting a command in the dropdown fills the editor. Check the draft before
            submitting or wait for the turn to finish. Press F6 to review a pending shell request without
            discarding your text.
          </p>
        </section>

        <section id="limits">
          <h2><span className="anchor">#</span>Limits and accessibility</h2>
          <p>
            The inline menu shows up to eight adjacent rows. Fewer rows fit on a short screen. Use the arrows
            to move beyond the visible rows. Mouse actions are optional. See the{" "}
            <a href="/docs/slash-commands">slash command reference</a> for full syntax.
          </p>
        </section>
      </main>
      <Toc items={TOC} />
    </>
  );
}
