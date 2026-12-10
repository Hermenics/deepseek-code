# Pods on Linux

## Operator desktop

In a Pod's workspace, open **Desktop → Start desktop**. A private X display opens with a terminal. Click the picture to focus a window, type using the keyboard or text field, and use **Open files** to browse the Pod's own home. Leaving the tab or closing the browser keeps the applications running while the supervisor runs. **Stop desktop** and supervisor shutdown end the graphical session. Files in the Pod's desktop home survive either event.

The operator panel must be authenticated and served through loopback. The desktop uses its own X server, session bus, PID and network namespaces. It does not attach to the operator's display or home. A supervisor can host four displays. Sharing with another Pod enables read-only viewing for fifteen minutes. If a grant expires, is revoked, or the source stops before the service returns a frame response, the service withholds that frame. Frames already in transit can still arrive. Sharing does not create a new human login. Each operator with the panel credential already administers the workspace.

The desktop requires Linux with unprivileged user namespaces, bubblewrap with nested-namespace disabling support, Xvfb, xauth, xset, xdotool, metacity, xterm, Nemo, session D-Bus, Python 3 and Pillow with XCB support. Desktop files live under the database directory in `actors/<pod-id>/desktop-home`. Keep that directory private. Display frames use JPEG with one outstanding request per viewer. Refresh speed depends on encoding, connection and workload.

## Independent desktop app

The Debian package includes a launcher named **DeepSeek Pods** and the `deepseek-pods` command. The AppImage launches the same app. Both include the CLI, renderer, and matching Bun binary. They use the host's Python 3, PyGObject, GTK 3, WebKitGTK 4.1 and libnotify. The AppImage uses `unsquashfs` and private temporary extraction, including for background service launches. Keep the AppImage at a stable executable path if enabling login startup.

The **Service** menu opens the workspace, starts or stops the background supervisor, checks the local package cache and enables or disables a user systemd unit for login. On desktops supporting status icons, the same menu is available from the tray. Unread activity can trigger a native desktop notification. Closing the window leaves the service running. The app stores its database under `$XDG_DATA_HOME/deepseek-pods-app` (default `~/.local/share/deepseek-pods-app`). The service and app exchange the sign-in token through an owner-only Unix socket in the runtime directory. The panel listens on an ephemeral IPv4 loopback port.

```sh
deepseek-pods --start
deepseek-pods --status
deepseek-pods --updates
deepseek-pods --autostart enable
deepseek-pods --autostart disable
deepseek-pods --stop
```

The update check reads APT's local candidate; it requires a configured package source to discover a newer release. Apply a trusted replacement Debian package with the system package installer. For an AppImage update, stop the service, close the window and replace the image at its original path. Both methods keep app data outside the installation.

Build and test packages on a matching Linux amd64 or arm64 host with Bun, a C compiler, dpkg-deb, and squashfs-tools:

```sh
bun run build
packages=$(mktemp -d /tmp/pods-packages.XXXXXXXX)
python3 scripts/package-pods-linux.py "$packages"
python3 tests/pods-linux-package.py "$packages"
```

The packager carries upstream Bun notices for version 1.4.3. Supply the matching notices with `--bun-license` for a different Bun release.

The packaging smoke test extracts the Debian package into a temporary directory. It launches both services, loads the authenticated workspace in a real WebKit window on a disposable Xvfb display, then stops each service. It needs xvfb-run, xauth and dbus-run-session. It does not install packages or enable a login unit.

## Isolated workers

An isolated workspace contains exactly one Pod. Its supervisor, workers and subprocesses run inside an unprivileged Linux user namespace. The Pod has its own PID, IPC, mount and network namespaces, a synthetic identity (UID/GID 1000 inside that namespace), and separate project, database and home directories. The host kernel maps this identity to the launching OS user. A separate host login is not provisioned. This mode starts a new workspace and never imports another Pod's database or the operator's home credentials.

```sh
deepseek pods isolate init ./analysis-pod --name Analyst --instructions 'Review the project.'
deepseek pods isolate show ./analysis-pod
deepseek pods isolate exec ./analysis-pod list --json
deepseek pods isolate serve ./analysis-pod
```

Place project files in the new workspace's `project/` directory. Its inner path is `/workspace`. The service uses a new loopback port by default; supply `--port` to choose one. Interactive startup prints a local sign-in link. For unattended startup supply a private random `DEEPSEEK_BOTS_TOKEN` (at least 32 characters). Stop the foreground supervisor to terminate its workers. Launches and exit status are recorded in `audit.jsonl` outside the guest.

Both modes apply per-process CPU time, file size, open-file and core-dump limits. Default `--limits group` also enforces aggregate memory, CPU and task limits for the supervisor and its descendants through a user systemd manager with cgroup controllers. Set `--memory-mib`, `--cpu-percent` or `--tasks` when initializing. If the scope cannot start, no worker starts. Explicit `--limits process` uses only the per-process limits.

Network access is disabled by default. To route model requests to an operator-controlled local provider, specify `--provider-port PORT` at initialization and configure the private provider profile to use `http://127.0.0.1:8081/v1` inside the container. The relay forwards only POST requests to the chat completions and responses paths on the selected host loopback port. The container receives no other host network access. Supply any provider credentials in the Pod's private configuration; all processes within that Pod share its trust boundary.

The host needs Python 3, bubblewrap, prlimit and socat. Nested user namespaces are disabled in both sandbox modes; features requiring a second sandbox, including the private graphical desktop inside an already isolated worker workspace, will fail there. Run the isolated-worker regressions with `python3 tests/pods-linux-isolation.py -v`. Run the graphical session tests with `bun test tests/pods-linux-desktop.test.ts`.
