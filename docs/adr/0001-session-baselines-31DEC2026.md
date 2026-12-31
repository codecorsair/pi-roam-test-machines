# Reset a disposable VM on handoff, not release

Release ends exclusive access, not the session’s work. For a local libvirt VM with an owner-selected baseline, remember the last successful session and snapshot across releases and restarts. Restore before granting a different session access, or when the previous session or baseline is unknown.

Keep the last session if the VM is busy. Invalidate it before starting a restore: after an interrupted disk operation we cannot promise the old state is intact. This coordinates plugin users, not processes that can access libvirt directly.
