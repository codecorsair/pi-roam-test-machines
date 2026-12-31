## [Unreleased]

### Added

- Opt-in local libvirt baselines. A new session gets a fresh VM, while the last session can resume after release.
- A **Test Machines** row under **This Pi** in Pi's Settings, opening the page.

## [0.2.0]

### Added

- On a Windows host, **This device** lists the machine itself: its desktop live through a VNC server on the loopback
  address, and screenshots for agents.
- A setup note on that row while no VNC server answers, with **Set up with Pi** to ask the session to do it.

### Changed

- The screen sign-in asks for a user only when the server does.

### Fixed

- On a Windows host, guest key and password files and copied files may be given as Windows paths.

## [0.1.0]

### Added

- A **Test Machines** page and session tab: libvirt and Tart VMs, Docker, Podman and LXC (Incus) containers, and other
  machines by their SSH name, with their state, search, filters and hiding.
- Everything found is view only until a person enables it. Start, shut down, force off and a live screen.
- Agent tools: claim a target, start it, run commands, copy files, take screenshots, snapshot and revert, and make
  disposable containers from images a person allowed.
- A note per target telling agents when to use it, and a password logon for Windows VMs.
