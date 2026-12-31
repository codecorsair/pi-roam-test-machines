# Test Machines

See the VMs, containers and machines you test on, start and stop them, watch their screens, and let agents in Pi Roam
test on the ones you allow.

![The Test Machines page: VMs and containers with their state and actions](https://cdn.jsdelivr.net/npm/@jbcode/pi-roam-test-machines@0.2.0/media/test-machines.png)

## Install

Requires Pi Roam 1.10 or later in the 1.x series. On the Roam host:

```sh
pi-roam plugin install npm:@jbcode/pi-roam-test-machines
```

You can also paste `npm:@jbcode/pi-roam-test-machines` into **Add plugin** on Roam's Plugins page.

The plugin makes no VMs and installs nothing. It finds what these tools already have, and none of them is required:

| For | Needs |
| --- | --- |
| libvirt VMs | `virsh`, and your user in the `libvirt` group (never `sudo`) |
| Docker or Podman containers | the tool usable without `sudo` |
| LXC containers | [Incus](https://linuxcontainers.org/incus/), your user in the `incus` or `incus-admin` group |
| VMs on an Apple Silicon Mac | [Tart](https://tart.run) on that Mac |
| Another machine | a `Host` in `~/.ssh/config` that signs in with a key, without asking (Linux or macOS) |

## Use

Open the **Test Machines** tab from the **+** menu above a session's panes, or the full page from **⌘K → Switch app** or
from **This Pi** in the Global workspace's Settings. Only owners can.

1. Everything found is **view only**. Press **Enable** on what may be changed. Containers you haven't enabled are
   folded away.
2. Open a row for the rest: **When agents should use it**, snapshot permission, **Guest access**, hiding and removing.
3. **Add machine** takes another computer by its SSH name. Its own VMs and containers are listed under it.
4. **Images** holds the images agents may make disposable containers from. Search this device and Docker Hub, or type
   a full name (`ghcr.io/org/image:tag`, or `images:alpine/3.21` for LXC).

Then ask an agent, for example:

> Check that the installer works on a clean Fedora container and on the Windows VM.

## What agents can do

Tools `jbcode__test_machines__tools__*`: list, claim, release, up, down, run, put, get, screenshot, snapshots, snapshot, revert
and create. The session's agents need Work on This device, and each tool can be switched off in Pi's settings.

- A session **claims** an enabled target before touching it, and only that session can use it. The page can release a
  claim.
- **Claiming a machine (`ssh:name`) gives a full shell on it**, so its VMs and containers can be reached from there
  whatever is enabled or hidden. Enable a machine only if you would give an agent that shell.
- A claim does not stop anything else, such as a person or another program, from using the same machine.
- **Revert** discards work, so each VM or container needs **Agents may revert to snapshots** switched on.
- **Disposable containers** come only from allowed images, with no host mounts or privileges. Only containers this Pi
  made are ever removed.

### Fresh VM for each new session

A local libvirt VM can start from a named snapshot on its first claim and whenever the claiming session changes.
This **discards the previous session's unsaved work**. Use a dedicated test VM and a trusted snapshot taken while
it was shut down. Enable the VM and **Agents may revert to snapshots**. With no claim held and Roam stopped,
add a `baselines` entry to `test-machines/state.json` in Pi's state folder, preserving all other fields:

```json
{ "baselines": { "libvirt:system:windows-test": "desktop-ready" } }
```

- Shut the guest down before release. Release keeps the disk. The same session can reclaim it after a Roam
  restart if nobody else claimed it. For a fresh start in that session, use `revert` with the baseline name.
- If a reset is needed and the VM isn't off, the claim fails instead of interrupting it. A failed restore
  grants no claim. Taking a snapshot with the baseline name is refused.
- Remove the entry and its matching `lastClaims` record with Roam stopped to return to ordinary claims.
  Targets without a baseline are unchanged. These rules coordinate agents, not direct hypervisor access.
  A reset doesn't delete other snapshots or isolate them from agents with revert permission.

## Copying files

A `get` from a container on another machine refuses anything holding symbolic links, which would otherwise be followed
to that machine's own files.

## VMs

**Guest access** (user, private key file, and an address if the VM's own can't be found) is needed to run commands,
copy files and, for Tart, take screenshots. A VM on its host's private network is not checked against known host keys,
since rebuilt test VMs change theirs; an address you type is, and so is every guest with a password file, whose key is
remembered on first use. After rebuilding one, remove the old key with `ssh-keygen -R test-machines-<vm>`.

**Windows.** Give a **password file** too to let agents run a command in a password logon. Anything that stores secrets
(browser cookies, the credential manager, DPAPI) fails silently over SSH without it. The password is read from the file
and sent to the guest inside the SSH connection. Commands and files go through `C:\work`.

**Tart.** Start runs a VM without a window and keeps the Mac awake for it. A stopped copy named `<vm>.snap.<name>` is
that VM's snapshot; taking or reverting one needs the VM off.

## LXC

LXC images are named `images:…`. In Incus's restricted user project, snapshots need
`incus project set user-<uid> restricted.snapshots=allow`. Beside Docker, containers may have no network until Docker's
`DOCKER-USER` chain lets `incusbr+` through
([Incus docs](https://linuxcontainers.org/incus/docs/main/howto/network_bridge_firewalld/)).

## Screens

**Show screen** opens a running VM or a Mac over VNC, watching until you press **Take control**.

- libvirt VMs need a VNC display on the loopback address, which is libvirt's usual one.
- A Mac or Tart guest needs Screen Sharing on, and asks for its user and password. The browser allows that sign-in only
  over HTTPS or on `localhost`.
- A real Mac's **screenshots** for agents need a tmux server `gui` started in its desktop session, from a terminal with
  Screen Recording allowed: `tmux -L gui new -d -s gui`.

### This Windows device

When Roam runs on Windows, **This device** lists the machine itself, so you can watch its desktop from wherever you use
Roam: enable it, then **Show screen**. Windows has no VNC server of its own. Install one, such as TightVNC or UltraVNC,
with a password and **loopback connections allowed**, on port 5900. Let it accept only loopback connections: Roam
carries the screen to your browser. While nothing answers, the row says how to set one up, and in a session's
tab **Set up with Pi** asks that session to do it. Agents can screenshot the desktop once they claim it, which needs Roam running in
your signed-in, unlocked session.

## What it stores and contacts

Enabled targets, claims, notes, added machines, guest settings and allowed images are kept in `test-machines/state.json` in Pi's
state folder. It reads `~/.ssh/config` for machine names. The image search asks your Docker or Podman and, for a
repository's versions, `hub.docker.com`.

## Credits

The live screen is [noVNC](https://github.com/novnc/noVNC) 1.4 (MPL-2.0). Icons are Google's Material Symbols
(Apache-2.0).
