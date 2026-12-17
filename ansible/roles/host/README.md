# Host Configuration

Configuration of the ODROID-M2 below Kubernetes: kernel, systemd, logging and update
discipline. These are the settings that Helm charts cannot manage because they apply to the
machine itself.

The [playbook](../../README.md) applies all of it; this document explains why each piece
exists. Every "Applying" section names the role that does the work and the tag that runs it on
its own. Commands are left in here only for what a playbook should not do unattended: one-off
repairs, tests that reset the board, and the drain around snap refreshes. `ansible-playbook`
runs from `ansible/`; every other command runs from the repository root.

## Layout

Every file under a role's `files/` sits at its **target-faithful path**:

```
ansible/roles/host/files/etc/systemd/system/rsyslog.service.d/10-faccessat2.conf
  -> /etc/systemd/system/rsyslog.service.d/10-faccessat2.conf
```

The exception is the watchdog overlay source, `ansible/roles/boot/files/watchdog.dts`, which is
compiled rather than copied.

## How the system got here

The board vendor shipped an Ubuntu 20.04 image. Moving to a current LTS meant two consecutive
`do-release-upgrade` runs, 20.04 to 22.04 to 24.04. Userspace moved with them; the vendor's
kernel and systemd did not.

They stayed behind because of an epoch. The vendor package is versioned
`5:245.4-4ubuntu3+...~focal`, and apt compares the leading `5:` before anything else, so
`5:245.4` outranks Ubuntu's `255.4`. apt therefore considers the installed package newer than
the one in the archive and never offers the upgrade. Nothing warns about this: the release
upgrade completes, the machine boots, and the mismatch only surfaces later as unrelated-looking
failures in individual services.

The consequence is a userspace built against systemd 255 running on systemd 245.

Only machines that reached their release this way are affected. The vendor's later images do
not ship its systemd at all: the Ubuntu 26.04 image comes with Ubuntu's own systemd 259 and a
6.1 kernel. Check which one a machine runs:

```bash
systemctl --version | head -1     # "systemd 245 (5:245.4-...~focal)" -- the epoch marks the vendor build
```

The playbook makes the same check. It applies the workarounds that exist because of the vendor
systemd -- the `faccessat2` drop-ins, the masked units and the cgroup parameter -- only where
that build is installed. Those that depend on the kernel follow what the kernel offers, and the
kernel's own defaults need one correction on every image: see [AppArmor](#apparmor).

This machine has since been rebuilt from the 26.04 image rather than upgraded a third time,
since `do-release-upgrade` would have carried the pinned systemd along once more. It now runs
Ubuntu's systemd 259 on the vendor's 6.1 kernel, so none of the systemd workarounds apply to it.
The sections below keep them documented for machines that still run the vendor build.

The rebuild started from an empty cluster and brought the volume data back from a Velero
backup. Everything else a rebuilt cluster needs comes from the repository: the playbook, the
platform chart, and the personal files and secrets in the vault. The Let's Encrypt
certificates, Longhorn's webhook certificates and the CSI driver deployments are recreated by
their controllers.

## Logging

### The seccomp symptom

systemd 245 predates the `faccessat2` syscall (439 on arm64) and therefore omits it from the
`@system-service` filter group. glibc 2.39 shipped with Ubuntu 24.04 does use it. Any service
with a `SystemCallFilter` that calls `faccessat2` is killed by seccomp with SIGSYS.

The failure looks like this:

```
audit: type=1326 ... comm="rsyslogd" sig=31 arch=c00000b7 syscall=439
audit: type=1326 ... comm="fstrim"   sig=31 arch=c00000b7 syscall=439
```

In practice this kills `rsyslog` and `fstrim` on every boot, so `/var/log/syslog` and
`/var/log/kern.log` stay empty and TRIM never runs. Check whether a system is affected with:

```bash
systemctl show rsyslog -p SystemCallFilter --value | tr ' ' '\n' | grep -x faccessat2
```

No output means the syscall is missing from the allowlist.

Separately, `journald` defaults to `Storage=auto`. That mode silently falls back to volatile
storage in `/run` when it cannot write persistently, so the logs are gone after the next
reboot — precisely when they matter most. `Storage=persistent` fails visibly instead.

### Applying

The `host` role (`--tags host`) installs the journald limits and, on the vendor systemd, both
drop-ins. It then reloads systemd, restarts journald and starts rsyslog.

On a machine that has been running without them, clear the failed state and the journal once by
hand:

```bash
sudo systemctl reset-failed rsyslog.service syslog.socket fstrim.service

sudo journalctl --verify                    # record the state before cleaning up
sudo rm -f /var/log/journal/*/*.journal~     # drop corrupted journal files
sudo systemctl restart systemd-journald
sudo journalctl --vacuum-size=1G
```

> **Do not use a global drop-in** in `/etc/systemd/system/service.d/`. `SystemCallFilter` is
> additive, but for units that carry *no* filter a global drop-in would create an allowlist
> permitting **only** `faccessat2` — breaking nearly every service on the system.

### Verifying

```bash
systemctl is-active rsyslog                             # -> active
logger "test" && sleep 2 && tail -1 /var/log/syslog     # -> the line shows up
sudo journalctl --disk-usage                            # -> within the new limit
```

The real test comes with the next reboot, because the seccomp kills happen at startup:

```bash
dmesg | grep -c "sig=31"                                # -> 0
stat -c "%n %s bytes" /var/log/syslog /var/log/kern.log # -> both > 0
sudo journalctl --list-boots | tail -3                  # -> previous boot present
```

`journalctl -b -1` is the indicator that matters: only once that works can a future incident
be analysed at all.

## Services that cannot run here

On the vendor systemd, six units fail on every boot. Five of them are collateral damage from
the pinned systemd described above, and `systemd-binfmt` asks for a kernel feature the vendor's
5.10 kernel does not have. On Ubuntu's own systemd with the 6.1 kernel, all six start normally.

| Unit | What it is for | Why it fails |
|---|---|---|
| `polkit` | Decides whether a program may perform a privileged action without being root — on a desktop, the password prompt when installing software | `libsystemd.so.0: version 'LIBSYSTEMD_253' not found` |
| `udisks2` | Detects and mounts removable media, such as a USB stick being plugged in | `libudev.so.1: version 'LIBUDEV_247' not found` |
| `fwupd` | Fetches firmware updates from LVFS, the cross-vendor service used for PC BIOS/UEFI | `libfwupdengine.so: cannot change memory protections` |
| `fwupd-refresh` | Downloads the LVFS metadata for `fwupd` once a day | follows from `fwupd` — `fwupdmgr refresh` needs the daemon |
| `fwupd-refresh.timer` | Triggers the above once a day | fails once its service is masked |
| `systemd-binfmt` | Registers foreign binary formats so the kernel runs them through an interpreter, e.g. ARM binaries on x86 via qemu | `CONFIG_BINFMT_MISC is not set` in this kernel |

The distribution builds `polkitd` and `udisksd` against the systemd its release ships. A vendor
systemd held at an older version provides those shared libraries at its own, older symbol
versions, so the binaries cannot resolve what they were linked against. `fwupd` fails a step
earlier: its unit sets `MemoryDenyWriteExecute=yes`, and the older systemd's seccomp filter for
that option rejects the `mprotect` call the dynamic loader needs.

None can be repaired without unpinning systemd, which on a vendor BSP risks an unbootable
system. None of them has a job on a headless Kubernetes node either: authorization runs through
`sudo`, there is no removable media to manage, and firmware comes from the board vendor rather
than LVFS.

Masking them states that plainly, stops the retries at every boot, and keeps the "failed units"
alert meaningful instead of permanently red.

`mask` rather than `disable` on purpose. `disable` only stops a unit from starting on its own —
it can still be started by hand or pulled in as another unit's dependency. `mask` links it to
`/dev/null` so it cannot start at all. These units genuinely cannot work here, so the stronger
statement is the accurate one. Both are reversible: `systemctl unmask <unit>`.

The real repair would be to unpin systemd and let the distribution's own version take over,
which would fix all four at once along with the seccomp problem above. That means overriding
apt's version comparison to install an apparently older package, on the component that boots the
machine. It is worth doing only with console access and a bootable recovery medium at hand, and
it is deliberately not part of this configuration.

The `host` role (`--tags host`) masks the units listed in `host_vendor_systemd_masked_units`,
and only on the vendor systemd. On any other systemd they start normally. It masks
`systemd-binfmt` only when the kernel lacks `binfmt_misc`, which shows as a missing
`/proc/sys/fs/binfmt_misc`. Units the distribution masks itself, such as `sudo.service` or
`rc.service`, are left alone.

Check what a unit pulls along before masking it:

```bash
systemctl list-dependencies --reverse polkit.service
```

On the image this lists only `ModemManager`, which declares `Requires=polkit.service` and so
could not start once polkit is masked. It is not masked but removed, on every host; see
[Packages without a job here](#packages-without-a-job-here).

Mask the timer along with its service. A timer whose service is masked still fires and still
fails, so masking only the service trades one failed unit for another. Check for companions
before masking anything:

```bash
systemctl list-unit-files 'fwupd*'
```

Verify none remain, and that the metric agrees:

```bash
systemctl list-units --state=failed
curl -s localhost:9100/metrics | grep 'state="failed"} 1'
```

## Packages without a job here

The board vendor's image ships two packages that have nothing to do on this machine. They run
fine, but they take updates, show up in the pending-update count and, after a library update,
in needrestart's list of services to restart.

| Package | What it is for | Why it has no job here |
|---|---|---|
| `modemmanager` | Manages mobile broadband modems (WWAN, LTE sticks) | The board has no WWAN hardware: no `/dev/cdc-wdm*` nodes, no `ww*` interfaces |
| `open-vm-tools` | Guest agent for virtual machines on VMware | The machine is bare metal; its units carry `ConditionVirtualization=vmware` and never start |

The `host` role (`--tags host`) purges the packages listed in `host_removed_packages`. No other
installed package depends on either. Their own dependencies stay behind as automatically
installed packages; remove them once by hand after the first run:

```bash
sudo apt autoremove --purge
```

The playbook does not autoremove on its own, because that would also remove whatever else apt
happens to consider unneeded at the time of a run.

### Verifying

```bash
dpkg -l modemmanager open-vm-tools 2>&1 | grep -E '^(ii|rc)'   # -> no output
```

## cgroup v2

### The problem

cgroups are the kernel interface through which the kubelet enforces a pod's CPU and memory
limits and reads its usage. The interface exists in two versions. v1 keeps a separate tree per
resource under `/sys/fs/cgroup/<controller>`; v2 has a single unified tree with every controller
attached to it.

systemd 245 boots into the *hybrid* layout by default: all controllers on v1, plus an empty v2
tree under `/sys/fs/cgroup/unified`. A current Ubuntu would boot into v2, but the pinned vendor
systemd decides this, not the distribution.

From Kubernetes 1.35 on, the kubelet's `failCgroupV1` defaults to `true`: on a v1 host it exits
at startup, and MicroK8s does not override this. The override (`--fail-cgroupv1=false`) only
postpones the problem, since upstream plans to remove v1 support altogether
([KEP-5573](https://kubernetes.dev/resources/keps/5573)).

Check the layout:

```bash
stat -fc %T /sys/fs/cgroup        # cgroup2fs = v2, tmpfs = v1 or hybrid
```

### Applying

The kernel command line is generated by flash-kernel from `/etc/default/flash-kernel` into
`/boot/boot.scr`; flash-kernel also rewrites that script on every kernel or initramfs update, so
the parameter has to go into the source, not into `boot.scr`. The kernel already has every
controller v2 needs (`CONFIG_MEMCG`, `CONFIG_CPUSETS`, `CONFIG_CGROUP_PIDS`,
`CONFIG_BLK_CGROUP`, `CONFIG_CGROUP_BPF`).

The switch needs a reboot, so drain the node first as described under
[Snap update discipline](#snap-update-discipline). Kubernetes 1.34 runs on both layouts, which
makes it the version to switch on: the cgroup change and the Kubernetes upgrade can then be done
and rolled back separately.

The parameter is needed only on the vendor systemd, and the `boot` role adds it only there.
Ubuntu's own systemd boots into v2 by default, and since systemd 258 it supports nothing else.

The `boot` role (`--tags boot`) appends the parameter to `LINUX_KERNEL_CMDLINE` unless it is
already there, keeping a timestamped backup of the file next to it. It then runs `flash-kernel`
and fails if the regenerated `/boot/boot.scr` does not contain the parameter. It does not
reboot; the summary at the end of the run says that a reboot is due.

```bash
sudo cp /boot/boot.scr /boot/boot.scr.pre-cgroupv2
ansible-playbook site.yml -K --tags boot --check --diff   # shows the one-line change
ansible-playbook site.yml -K --tags boot
sudo reboot
```

### Verifying

```bash
stat -fc %T /sys/fs/cgroup                      # -> cgroup2fs
cat /sys/fs/cgroup/cgroup.controllers           # -> cpuset cpu io memory pids
ls -d /sys/fs/cgroup/kubepods                   # pods live in the unified tree
microk8s kubectl top pods -A | head             # resource metrics still arrive
```

### Rolling back

Take the parameter out of the `boot` role first; otherwise the next playbook run adds it again.
Then restore the backup the role kept (`/etc/default/flash-kernel.<timestamp>~`):

```bash
sudo cp /etc/default/flash-kernel.<timestamp>~ /etc/default/flash-kernel
sudo flash-kernel
sudo reboot
```

This only works with Kubernetes 1.34 or older; on anything newer the kubelet will not start on
the hybrid layout.

## AppArmor

### The problem

Ubuntu confines snaps and containers with AppArmor. The vendor kernel has AppArmor built in but
does not start it: its `CONFIG_LSM` lists SELinux first, only one of the two can be active, and
without an `lsm=` parameter the first one wins. The machine then boots with SELinux switched on
but no policy loaded, which enforces nothing, and with AppArmor off:

```bash
cat /sys/kernel/security/lsm      # "capability,yama,selinux" -- AppArmor missing
aa-enabled                        # "No - disabled at boot."
```

Two consequences follow. snapd has no AppArmor backend, so strictly confined snaps would run
without their profiles; `snap debug sandbox-features` lists no `apparmor` line. containerd
likewise starts every container without its default profile.

The visible symptom is a warning on every call into a snap, including the completion setup in
`~/.zshrc`, which calls `microk8s.kubectl` and `microk8s.helm3` on each login:

```
cmd_run.go:1587: WARNING: cannot create user data directory: failed to verify SELinux context
of /home/<user>/snap: cannot locate "matchpathcon" executable
```

snapd sees selinuxfs mounted, takes SELinux for active, and wants to check the security label
of `~/snap`. Installing `selinux-utils`, which ships `matchpathcon`, would only silence the
check; SELinux would still be the wrong module.

### Applying

The `boot` role (`--tags boot`) appends `lsm=` with the modules in `boot_lsm`
(`yama,integrity,apparmor`) to `LINUX_KERNEL_CMDLINE` in `/etc/default/flash-kernel`, unless the
line already has an `lsm=`, keeping a timestamped backup. It then runs `flash-kernel` and fails
if the regenerated `/boot/boot.scr` lacks any expected parameter, as described under
[cgroup v2](#applying-1). `boot_lsm` lists only modules this kernel has built in; Ubuntu's own
kernels start Landlock and Lockdown too, which this one lacks. `integrity` is the kernel's own
entry from `CONFIG_LSM`; it registers only with IMA or EVM, neither of which is built, so it
does not show up in the active list.

The switch needs a reboot; drain the node first as described under
[Snap update discipline](#snap-update-discipline). After the reboot snapd notices the changed
kernel features and regenerates the profiles of all installed snaps by itself.

```bash
ansible-playbook site.yml -K --tags boot --check --diff   # shows the one-line change
ansible-playbook site.yml -K --tags boot
```

### Verifying

```bash
cat /sys/kernel/security/lsm                         # -> capability,yama,apparmor
aa-enabled                                           # -> Yes
snap debug sandbox-features | grep ^apparmor         # a line of features, ends in support-level:partial
microk8s kubectl get pods -A | grep -v Running       # nothing but Completed jobs
```

snapd rates the support as `partial`, and `confinement-options` keeps lacking `strict`. That is
the kernel, not the parameter: the vendor kernel carries mainline AppArmor without Ubuntu's
patches, so features such as D-Bus and Unix socket mediation are missing from the list. Strict
snaps get their profiles but not the full sandbox Ubuntu's kernels give them. MicroK8s is a
classic snap and is not confined either way.

### Rolling back

Take the parameter out of the `boot` role first, then restore the backup the role kept
(`/etc/default/flash-kernel.<timestamp>~`), run `sudo flash-kernel` and reboot.

## Deadlock recovery

### The problem

The vendor's 5.10 kernel is built without any lockup detector — `CONFIG_DETECT_HUNG_TASK`,
`CONFIG_SOFTLOCKUP_DETECTOR` and `CONFIG_PSI` are all disabled, and there is no hardware
watchdog device by default. Its 6.1 kernel adds `CONFIG_DETECT_HUNG_TASK`, which reports tasks
stuck in uninterruptible sleep but does not act on them unless `kernel.hung_task_panic` is set.
The other two are still missing there. A machine that deadlocks in uninterruptible sleep therefore stays
up, answers pings, and serves nothing — indefinitely, with nothing to notice or end it.

Check what a given kernel offers:

```bash
ls /proc/sys/kernel/ | grep -E "hung|lockup|watchdog|panic"
ls /proc/pressure /dev/watchdog 2>/dev/null
```

`panic_on_rcu_stall` is usually the only detector that survives such a configuration, and it is
a partial measure: tasks blocked on dead storage yield the CPU and pass through quiescent
states, so they do not reliably produce a stall. It costs nothing and covers a genuinely stuck
CPU, but it cannot be the whole answer.

The hardware watchdog can. It does not depend on the kernel noticing anything — if nothing feeds
it, the board resets.

### The watchdog is present but switched off

Check before concluding there is none. The device tree may carry the node with
`status = "disabled"` while the driver is built into the kernel:

```bash
grep -r . /proc/device-tree/watchdog*/status /proc/device-tree/watchdog*/compatible 2>/dev/null
grep -E "CONFIG_(WATCHDOG|DW_WATCHDOG)=" /boot/config-$(uname -r)
```

A node reading `disabled` next to a compiled-in driver means only the node needs enabling, which
a device tree overlay does. Newer vendor kernels ship one for this as `wdt.dtbo` in their own
package. For kernels without it, `ansible/roles/boot/files/watchdog.dts` does the same.

### Applying

The `host` role installs the sysctls and applies them (`--tags host`). The `boot` role
(`--tags boot`) handles the rest:

1. Picks the overlay: the kernel's own `wdt.dtbo` if the overlay directory of the running
   kernel has it, otherwise `watchdog.dts`, compiled in a scratch directory.
2. Applies it offline to the board's device tree. If `/watchdog@feaf0000` does not come out as
   `okay`, the role stops before anything under `/boot` changes. This check costs nothing and
   turns a failed boot into a caught mistake.
3. Installs the compiled overlay into the overlay directory of the running kernel. The
   kernel's own overlay is already there.
4. Appends the overlay name (`wdt` or `watchdog`) to the `overlays=` line under `[generic]` in
   `/boot/config.ini`, keeping a timestamped backup. The file has an `overlays=` line in every section; only that one
   changes. A broken `config.ini` means booting from removable media to repair it.
5. Installs `10-watchdog.conf` and re-executes systemd.

It does not reboot. Reboot once the run is through.

The same offline check by hand:

```bash
dtc -I dts -O dtb -o /tmp/watchdog.dtbo ansible/roles/boot/files/watchdog.dts
fdtoverlay -i "$(readlink -f /boot/dtb)" -o /tmp/merged.dtb /tmp/watchdog.dtbo
fdtget /tmp/merged.dtb /watchdog@feaf0000 status     # -> okay
```

### Verifying

```bash
sysctl kernel.panic_on_rcu_stall kernel.panic       # -> 1 and 10
ls -l /dev/watchdog                                 # exists after the reboot
systemctl show -p RuntimeWatchdogUSec               # -> 2min
journalctl -b | grep -i "hardware watchdog"         # names the driver and the timeout applied
```

The journal line matters: the driver clamps the requested timeout to its own maximum, and this
is where you find out what you actually got. `/sys/class/watchdog/` carries that information on
kernels built with `CONFIG_WATCHDOG_SYSFS`; without it, the journal is the only report.

### Testing that it really resets

Configuration proves the driver answers ioctls, not that the hardware pulls the reset line.
Testing that means letting the watchdog bite, which hard-resets the board — so drain the node
first and confirm every volume reads `detached`.

systemd holds `/dev/watchdog` open, and a second open fails with `EBUSY`, so it has to let go
first. Doing that through a separate drop-in is deliberate: the machine comes back with the
watchdog unfed rather than into a reset loop.

```bash
printf '[Manager]\nRuntimeWatchdogSec=0\n' | sudo tee /etc/systemd/system.conf.d/99-watchdog-test.conf
sudo systemctl daemon-reexec
systemctl show -p RuntimeWatchdogUSec               # -> 0, systemd has released it

sudo sh -c 'exec 3>/dev/watchdog; sleep 600'        # open, never feed
```

The board resets within roughly the configured timeout; the session dies without warning. That
is the pass condition. Afterwards:

```bash
sudo rm /etc/systemd/system.conf.d/99-watchdog-test.conf
sudo systemctl daemon-reexec
systemctl show -p RuntimeWatchdogUSec               # -> back to 2min
```

### After every kernel update

This applies to the compiled overlay only. A kernel that ships `wdt.dtbo` brings it along with
every update.

`/boot/overlays` points into a version-specific directory that a kernel update replaces, and the
compiled `.dtbo` belongs to no package. An update therefore removes it silently, taking the only
self-heal with it. After rebooting into the new kernel, install the overlay again and
reboot once more:

```bash
ansible-playbook site.yml -K --tags boot
sudo reboot
```

The "watchdog not active" alert exists to catch this when the step is forgotten.

## Snap update discipline

### The problem

MicroK8s is distributed as a snap, and snapd refreshes snaps automatically up to four times a
day. A refresh restarts `containerd` and `kubelite` without warning. If a CSI driver such as
Longhorn is serving volumes over iSCSI at that moment, its instance manager is killed while
the filesystems on those volumes are still mounted. The block devices vanish underneath them,
ext4 aborts its journal and remounts read-only, and every pod holding a persistent volume
loses its data until the node is repaired.

Refreshing the snap's base has the same effect, because snapd restarts the snaps that use it:

```bash
snap list                                     # note the base column
grep ^base /snap/microk8s/current/meta/snap.yaml
```

### Applying

The `microk8s` role (`--tags microk8s`) holds `microk8s`, the base it reads from the snap's
`meta/snap.yaml` (`core22` today) and `snapd`. The command it runs is:

```bash
sudo snap refresh --hold microk8s core22 snapd
```

The role never refreshes MicroK8s itself. It installs the channel in `microk8s_channel` only if
the snap is missing. If the installed snap tracks a different channel, the role stops and points
here.

The hold is indefinite and blocks both automatic refreshes and a blanket `snap refresh`.
A targeted `snap refresh microk8s` still works, which is the intended path for controlled
updates.

`snapd` is held for a narrower reason. Refreshing it restarts `snapd.service`, and an
unattended refresh arrives in one of four daily windows -- almost certainly while volumes are
attached. Whether that restart also reaches the microk8s services was measured on 2026-09-04:
refreshing 2.76.2 to 2.76.3 restarted `snapd.service` alone, while all six
`snap.microk8s.daemon-*` units kept the start timestamps they had from the last boot. A single
observation is not a guarantee, so the drain described below stays the documented path -- but
the exposure is narrower than it looked. The price of the hold is that snapd's own security
fixes no longer arrive by themselves.

`microk8s stop` does **not** unmount CSI volumes. There is no `umount` anywhere in the snap,
and the stop script's first act is to stop kubelite, which kills the pod serving the iSCSI
targets. Every mount kubelet made stays behind pointing at a device that no longer answers --
the same state an unplanned restart produces, and the reason a later shutdown blocks.

Remove the workloads first, so the CSI driver unmounts and the storage layer detaches while its
provider is still alive:

```bash
microk8s kubectl cordon <node>
microk8s kubectl drain <node> --ignore-daemonsets --delete-emptydir-data --timeout=180s
microk8s kubectl -n longhorn get volumes.longhorn.io   # wait for detached
microk8s stop
sudo snap refresh microk8s
microk8s start
microk8s kubectl uncordon <node>                       # right away, see below
```

On a single node, `drain` never finishes. Longhorn guards its instance manager with a
PodDisruptionBudget (`node-drain-policy: block-if-contains-last-replica`), and the only replica
of every volume is on this node. Let it time out (`--timeout=180s`); what counts is that every
volume reads `detached` and that no CSI mounts are left:

```bash
awk '$2 ~ /globalmount|kubernetes\.io~csi/' /proc/mounts | wc -l   # -> 0
lsblk -dn -o NAME | grep -c '^sd'                                  # -> 0
```

`microk8s stop` passes `--disable` to the kubelite service, so the cluster does not come back
on its own after a reboot. Start it with `microk8s start`.

Uncordon as soon as the API server answers. Until then nothing evicted by the drain can be
scheduled -- CoreDNS included -- and the failures cascade: without DNS the Longhorn manager
cannot reach its own admission webhook and exits, the CSI plugin cannot reach the manager and
falls into a long CrashLoopBackOff, and without the CSI plugin no volume mounts. The CSI plugin
stays in its backoff even after the manager is back; restart it rather than waiting:

```bash
microk8s kubectl -n longhorn delete pod -l app=longhorn-csi-plugin
```

### Minor upgrades

A targeted refresh with `--channel` moves the held snap to a new Kubernetes minor version; the
hold stays in place. Go one minor at a time (1.34 to 1.35 to 1.36), as the Kubernetes version
skew policy requires, and take a backup before each step:

```bash
B=<backup-dir>/$(date +%F)-pre-<version>
install -d -m 0700 "$B"

# 1. volume data
velero -n platform backup create pre-<version>-$(date +%F) --from-schedule local-weekly --wait

# 2. cluster state: every API object lives in etcd
C=/var/snap/microk8s/current/certs
/snap/microk8s/current/etcdctl --endpoints=https://127.0.0.1:12379 \
  --cacert=$C/ca.crt --cert=$C/server.crt --key=$C/server.key snapshot save "$B/etcd.db"

# 3. arguments, certificates and credentials of the current revision (contains private keys)
sudo tar -C /var/snap/microk8s -czf "$B/snap-data-$(readlink /var/snap/microk8s/current).tgz" \
  "$(readlink /var/snap/microk8s/current)"
sudo chown "$USER": "$B"/*.tgz && chmod 0600 "$B"/*
```

The datastore is etcd (alongside flannel), not dqlite: `microk8s dbctl` does not apply, and etcd
3.6 dropped `etcdctl snapshot status`, which moved to `etcdutl` -- a binary the snap does not
ship. `snapshot save` verifies the file's checksum itself.

etcd is not the MicroK8s default. A fresh install enables the `ha-cluster` addon, which runs
dqlite and Calico; disabling it switches to etcd and flannel and resets the cluster. On a single
node there is nothing to gain from HA, and dqlite writes far more: on slow storage it stalled
often enough for kubelite to restart, after which the kubelet never found its own node again.
The `microk8s` role therefore disables `ha-cluster` right after a fresh install
(`microk8s_ha_cluster: false`). It refuses to on a cluster that holds anything beyond MicroK8s'
own namespaces, since the switch would wipe it.

Either datastore needs fast storage. On an SD card even etcd fell behind once Longhorn started
creating its objects, with the same restarts. `/var/snap/microk8s` therefore lives on the NVMe
drive (see the storage role).

Then run the drain procedure above with `sudo snap refresh microk8s --channel=<version>/stable`
in place of the plain refresh. Afterwards set `microk8s_channel` in
`ansible/roles/microk8s/defaults/main.yml` to the new channel. Until then the playbook refuses
to run the `microk8s` role, because the installed channel no longer matches.

All three parts are needed because a revert is incomplete. `snap revert microk8s` brings back
the previous binaries and the revision-specific `$SNAP_DATA` (`/var/snap/microk8s/<rev>`), but
not `$SNAP_COMMON`, which holds the etcd data and the container images. If etcd refuses its data
after a revert, restore the snapshot into `/var/snap/microk8s/common/var/run/etcd` after moving
the current directory aside.

Check after each step: `microk8s kubectl get nodes` shows the new version, all pods run, every
Longhorn volume is `healthy`, and `velero backup-location get` reports `Available` (it lags until
the object store is back up).

The snap also ships Helm, and `scripts/helm-platform` uses it (`microk8s.helm3`), so a minor
upgrade can change Helm along with Kubernetes. MicroK8s 1.36 brought Helm 3.20, which keeps
null defaults of subcharts during schema validation and rejected every chart schema that did
not allow them. Render the platform once after each step, before the next deploy needs it:

```bash
scripts/secrets-values --placeholders |
  microk8s.helm3 template platform ./platform -n platform -f - > /dev/null   # errors show up here
```

The placeholders stand in for every secret in `secrets/mapping.yaml` without touching the
vault. Without them, templates that require a credential stop the render before it gets far.

The previous revision's Helm stays available as `/snap/microk8s/<previous-rev>/bin/helm`
until the next refresh; both deploy scripts take it through `HELM=<path>`.

The 1.35 release notes say the ingress addon moved from NGINX to Traefik. The cluster does not
use the addon: Traefik comes from the platform chart (see
[`charts/traefik`](../../../charts/traefik/README.md)), and the `ingress` addon stays disabled. Do not
enable it -- it binds the same host ports and creates the same IngressClass. A refresh does not
update the addon definitions either: `microk8s enable` reads them from the addon repository
under `/var/snap/microk8s/common/addons/`, which keeps the version from installation until
`microk8s addons repo update` is run.

### Recovering stranded volumes

If the devices are already gone while the mounts are still listed, detach them before
rebooting -- otherwise the shutdown blocks on filesystems that cannot answer. Confirm the
situation first; a bounded read returns immediately when the device is dead:

```bash
timeout 5 dd if=/dev/sda of=/dev/null bs=512 count=1   # no output, non-zero exit = gone
```

Then detach, deepest paths first. Lazy unmount returns at once instead of waiting on dead I/O;
the pending writes are lost either way, since their target is already gone:

```bash
awk '$2 ~ /globalmount|kubernetes\.io~csi/ {print $2}' /proc/mounts \
  | awk '{print length"\t"$0}' | sort -rn | cut -f2- \
  | while read -r m; do sudo umount -l "$m"; done
sudo iscsiadm -m node --logoutall=all
```

Before rebooting, `/proc/mounts` should list none of those paths and `lsblk` should show no
leftover `sd*` devices.

Holding updates means nothing reminds you they exist. The metrics and alerts described below
close that gap.

### Verifying

```bash
snap list --all microk8s core22 snapd   # the Notes column shows "held"
snap refresh --time                     # hold is reflected in the schedule
```

## Changing the node's address

MicroK8s issues two certificates that name the node's IP addresses: the API server's
`server.crt` and the kubelet's serving certificate, `kubelet.crt`. Neither is reissued on its
own here.

### The API server certificate

Out of the box, MicroK8s' `apiservice-kicker` compares the output of `hostname -I` with
`server.crt` every five seconds. On any difference it reissues the certificate, then stops
kubelite, kills every container and restarts containerd. That is a hard kill under mounted
volumes. Databases and Prometheus lose whatever they had not flushed, and Prometheus starts
with a repaired WAL, which raises the TSDB maintenance alert.

The difference can be momentary. `hostname -I` includes the dynamic IPv6 addresses. When
unattended-upgrades updates a library that systemd-networkd uses, needrestart restarts
networkd. While networkd renews its leases, the address list briefly differs from the one in
the certificate. Two library updates in one run were enough for two complete kills in a minute.

The `microk8s` role therefore creates `$SNAP_DATA/var/lock/no-cert-reissue`. MicroK8s itself
sets this lock on nodes that join a cluster. With the lock, the kicker no longer looks at the
addresses at all. The certificate keeps the names it was issued with, and connections to the
API server through `127.0.0.1` and the service address `10.152.183.1` are not affected. After a
real address change, reissue it by hand. This restarts only kubelite; the containers keep
running:

```bash
sudo microk8s refresh-certs --cert server.crt
```

### The kubelet certificate

`kubelet.crt` is issued once at installation and never again; `microk8s refresh-certs` does
not cover it.

After the address changes, the API server can no longer verify the kubelet. Everything that
goes through the kubelet fails, while the pods themselves keep running:

```
error: unable to upgrade connection: error dialing backend: tls: failed to verify certificate:
x509: certificate is valid for <old-ip>, ..., not <new-ip>
```

That covers `kubectl exec`, `logs` and `port-forward`, and metrics-server, so `kubectl top`
has no data. Compare the certificate with the current addresses:

```bash
openssl x509 -in /var/snap/microk8s/current/certs/kubelet.crt -noout -subject -ext subjectAltName
ip -br addr
```

Reissue it with the same key and CA, the same way MicroK8s does at install time. Take the
subject and the list of names from the old certificate and replace only the address that
changed. `openssl` prints `IP Address:`, the configuration expects `IP:`. The block keeps the
old certificate, verifies the new one, and swaps the files only afterwards:

```bash
sudo bash -c 'set -euo pipefail
D=/var/snap/microk8s/current/certs
N=$(hostname | tr "[:upper:]" "[:lower:]")
SAN="DNS:$N, IP:<new-ip>"                 # plus every other address of the old certificate
cp -a $D/kubelet.crt $D/kubelet.crt.pre-ipchange
openssl req -new -sha256 -subj "/CN=system:node:$N/O=system:nodes" -key $D/kubelet.key \
    -addext "subjectAltName = $SAN" \
  | openssl x509 -req -sha256 -CA $D/ca.crt -CAkey $D/ca.key -CAcreateserial -days 3650 \
      -extfile <(echo "subjectAltName = $SAN") -out $D/kubelet.crt.new
openssl verify -CAfile $D/ca.crt $D/kubelet.crt.new
openssl x509 -in $D/kubelet.crt.new -noout -ext subjectAltName
chown --reference=$D/kubelet.crt $D/kubelet.crt.new
chmod --reference=$D/kubelet.crt $D/kubelet.crt.new
mv $D/kubelet.crt.new $D/kubelet.crt'
sudo snap restart microk8s.daemon-kubelite
```

Restarting kubelite leaves the containers running and the volumes mounted. Afterwards `kubectl
exec` and `kubectl top nodes` work again.

The simpler path is to avoid the change: give the machine its final address before MicroK8s is
installed.

## TRIM scope

### Why TRIM matters

Flash storage cannot overwrite in place. A cell must be erased before it is rewritten, and
erasing happens in large blocks. When a file is deleted the filesystem marks the space free,
but the device controller is never told — to it those blocks still look like live data it must
preserve during wear levelling.

TRIM is the notification that those blocks are no longer needed. The controller can then erase
them in the background and keep a pool of ready-to-write blocks. Without it that pool shrinks,
and writes increasingly require a read-modify-erase-write cycle. The result is slower writes
and faster wear, because each logical write costs more physical erase cycles.

Running it weekly rather than continuously is the usual compromise: the `discard` mount option
issues a TRIM on every delete, which hurts latency on many devices.

### The problem

The stock `fstrim.service` reads its list of targets from `/proc/self/mountinfo`, so it trims
**everything currently mounted**. On a Kubernetes node that includes volumes provided by a CSI
driver over iSCSI. Those advertise discard support:

```bash
lsblk -o NAME,DISC-GRAN,DISC-MAX,MOUNTPOINT
```

so `fstrim` sends discards down the iSCSI path into the storage engine. That subsystem is
exactly the one most likely to be fragile under load, and a distributed volume has its own
notion of which blocks are free across replicas. Trimming it from the host is at best
redundant work and at worst a stall in the storage path.

Restrict the service to the machine's own devices and let the storage layer handle its own
volumes through its own tooling.

### Applying

The `host` role installs the drop-in (`--tags host`). On a fresh install that is all there is
to it.

On a machine where TRIM has not run for a long time, do the first pass by hand. The timer may
fire a long-delayed catch-up run: `fstrim.timer` has `Persistent=true`, so a run missed while
the service was broken is executed at the next opportunity. Mask the timer before the playbook
installs the drop-in, then run the initial pass by hand and watch it:

```bash
sudo systemctl mask fstrim.timer
ansible-playbook site.yml -K --tags host

# One device at a time. The first pass after a long gap has the most work to do.
time sudo fstrim --verbose /
time sudo fstrim --verbose /mnt/data

sudo systemctl unmask fstrim.timer
sudo systemctl start fstrim.service
```

Watch load and I/O from a second shell while the manual passes run:

```bash
watch -n1 'uptime; grep -E " (mmcblk0|nvme0n1) " /proc/diskstats'
```

If a pass stalls the machine noticeably, leave the timer masked and run `fstrim` by hand at a
quiet time instead.

### Verifying

```bash
systemctl cat fstrim.service | grep ExecStart   # only the intended mountpoints
systemctl is-failed fstrim.service              # -> not failed
systemctl list-timers fstrim.timer              # active again, next run scheduled
```

## Multipath and Longhorn volumes

### The problem

Longhorn attaches every V1 volume to the node as an iSCSI disk with vendor `IET` and product
`VIRTUAL-DISK`. Its WWID is derived from the iSCSI target ID, not from the volume:

```bash
cat /sys/block/sd*/device/wwid    # naa.60000000000000000e00000000010001, ...0e00000000030001, ...
```

Target IDs are reused, so a newly attached volume — a pod moving, a restart, the temporary
clone a Velero data mover backup mounts — can come up with a WWID that `multipathd` has already
recorded. `multipathd` then claims the disk as a multipath map (`mpatha`), and the CSI driver's
mount fails with

```
mount: ... /dev/longhorn/pvc-...: already mounted or mount point busy.
```

`lsblk` shows the map stacked on the disk. Which attach hits it depends on which target ID the
volume happens to get, so the failure is intermittent. A backup whose clone is caught this way
times out after 30 minutes with `timeout on preparing data upload`.

Nothing on this machine needs multipath: the only other disks are the eMMC and the NVMe drive,
each with a single path. The stock configuration has no blacklist, so Longhorn's disks are
excluded by vendor and product — the fix the Longhorn documentation gives for this error. It
leaves `multipathd` running for any device that is not a Longhorn volume.

### Applying

The `host` role installs the configuration and runs `multipathd reconfigure` (`--tags host`).
A disk that was already claimed before that stays claimed. Release it by hand; the CSI driver
mounts it on its next retry:

```bash
sudo multipath -f mpatha
```

### Verifying

```bash
sudo multipath -ll                 # -> no output
ls /sys/block | grep dm-           # -> no output
```

The end-to-end check is a backup whose data mover mounts a clone of every labelled PVC:

```bash
velero -n platform backup create verify-multipath --from-schedule local-daily --wait
```

## Unattended upgrades

### The problem

Out of the box, unattended-upgrades installs only from `-security`, once a day. Two timers
drive it: `apt-daily.timer` refreshes the package lists at 06:00 or 18:00 plus a random delay
of up to twelve hours, `apt-daily-upgrade.timer` installs at 06:00 plus up to an hour. The
refresh therefore usually lands *after* the day's install. A security update published
overnight shows up as pending in the morning and stays pending until the next morning, so an
alert on pending security updates fires nearly every day for something that fixes itself.
Bug fixes from `-updates` are never installed at all.

`apt.systemd.daily`, which both timers run, also keeps a stamp per step and skips a step whose
last run is younger than its `APT::Periodic` interval. With the default of one day, running the
timers more often changes nothing on its own.

### Applying

The `host` role (`--tags host`) installs:

| File | Effect |
|---|---|
| `/etc/apt/apt.conf.d/52unattended-upgrades-local` | adds `-updates` to the allowed origins; sets both `APT::Periodic` intervals to `always` |
| `/etc/systemd/system/apt-daily.timer.d/10-interval.conf` | refreshes the lists every four hours at :00, up to 15 minutes late |
| `/etc/systemd/system/apt-daily-upgrade.timer.d/10-interval.conf` | installs every four hours at :30, up to 15 minutes late |

The refresh always finishes before the install that follows it, so a fix is installed at most
about four and a half hours after it is published. With the intervals at `always`, the timers
alone decide how often both steps run.

The apt configuration is a file of its own rather than an edit of `50unattended-upgrades`,
which belongs to the package. APT reads it later, appends its origin to the list there and
overrides `20auto-upgrades`.

The board vendor's repository is deliberately not an allowed origin. It ships the kernel, the
boot loader and the boot script; an update that leaves the board unbootable needs someone at the
machine. Its updates appear in the weekly update report and are installed by hand. Snaps are not
apt packages and follow "Snap update discipline" above.

More packages and more runs mean more of what an upgrade does on its own. needrestart restarts
services whose libraries were replaced, which for systemd-networkd used to kill every container
(see "Changing the node's address"). Kernel and library updates still wait for a reboot, which
`node_reboot_required` reports.

### Verifying

```bash
apt-config dump Unattended-Upgrade::Allowed-Origins APT::Periodic
systemctl list-timers 'apt-daily*'
sudo unattended-upgrade --dry-run --debug 2>&1 | grep -E "Allowed origins|Packages that will be upgraded"
```

After a run, `/var/log/unattended-upgrades/unattended-upgrades.log` shows what was installed
and why a package was left out.

## Update visibility

### The problem

Holding a snap (see above) means nothing tells you an update exists. Distribution packages
have the same gap in the other direction: unattended-upgrades installs them, but nothing
reports what is outstanding, whether it still runs, or that a reboot is now required.

Both gaps are filled by writing metrics into the node_exporter textfile collector, so update
state shows up beside every other host metric and can be alerted on.

### What is exported

`node-exporter-apt` (Python, uses `python3-apt`):

| Metric | Meaning |
|---|---|
| `apt_upgrades_all_pending` | packages that can be upgraded |
| `apt_upgrades_security_pending` | of those, ones from a security source |
| `apt_upgrades_pending{origin,archive}` | breakdown by source |
| `node_reboot_required` | `/var/run/reboot-required` exists |
| `apt_periodic_last_success_timestamp_seconds{action}` | when the list refresh (`update`) or unattended-upgrades (`upgrade`) last succeeded |

The timestamps are the modification times of `update-stamp` and `upgrade-stamp` in
`/var/lib/apt/periodic/`. `apt.systemd.daily` touches each only after its step exited
successfully, so a run that failed, or one that did not happen, leaves the old time. A
pending security update alone says little while unattended-upgrades runs every few hours;
the alerts look at these timestamps instead, and at security updates that stay pending for a
whole day.

Note that Ubuntu mirrors security fixes into `-updates`, so a package can appear in both
archives. The script counts a package as a security update if *any* of its origins is a
security source, which matches what `/usr/lib/update-notifier/apt-check` reports.

`node-exporter-snap` (Python, standard library only):

| Metric | Meaning |
|---|---|
| `snap_refresh_available{snap,held}` | a newer revision exists on the tracked channel |
| `snap_newer_track_available{snap,held,track,newest}` | a newer version track than the tracked one has a stable channel |
| `node_watchdog_present` | `/dev/watchdog` exists |

It queries snapd over its REST socket rather than parsing CLI output. The socket is
world-readable and these are read-only queries, so no privileges are needed:

```bash
curl -s --unix-socket /run/snapd.socket http://localhost/v2/snaps
```

Two sources are combined deliberately. `/v2/find?select=refresh` is what `snap refresh --list`
uses, but whether it includes held snaps is not guaranteed — and a held snap is exactly the one
whose updates must not go unnoticed. Held snaps are therefore also compared directly against
the revision their channel currently offers.

That comparison uses the snap's `channel` field rather than `tracking-channel`. A snap may
track a branch such as `4.0/stable/ubuntu-24.04`, which the channel map does not list, while
`channel` holds the resolved track/risk pair that does.

A refresh never leaves the tracked track, so `snap_refresh_available` stays silent when a new
Kubernetes minor version comes out: MicroK8s publishes each one as a track of its own (`1.36`,
`1.37`, ...). `snap_newer_track_available` covers that gap for every snap on a numeric track. It
compares the tracked track with the highest numeric track that has a `stable` channel, compared
as numbers, so `1.100` counts as newer than `1.37`. Suffixed tracks such as `1.36-strict` are
another packaging of the same version and do not count, nor do `latest` or a pre-release
that has only `edge` or `beta`. A snap whose channel map cannot be fetched (offline) gets no
line, which the alert treats as OK.

Both scripts write atomically, because node_exporter may read a file at any moment.

### Applying

The `host` role installs both scripts, the service and the timer, and enables the timer
(`--tags host`). The timer's first run comes within the hour; to get the files right away:

```bash
sudo systemctl start node-exporter-textfile.service
```

The service unit deliberately carries **no** `SystemCallFilter`. On a system affected by the
`faccessat2` defect described above, any allowlist would kill these scripts with SIGSYS.

Then let node_exporter read the directory and query systemd, by adding to its chart values:

```yaml
extraArgs:
  - --collector.systemd
  - --collector.textfile.directory=/host/textfile
extraHostVolumeMounts:
  - name: textfile
    hostPath: /var/lib/prometheus/node-exporter
    mountPath: /host/textfile
    readOnly: true
  - name: dbus
    hostPath: /run/dbus/system_bus_socket
    mountPath: /var/run/dbus/system_bus_socket
    readOnly: true
```

The systemd collector reaches systemd over the D-Bus system bus, which a container does not see
by default. node_exporter dials `/var/run/dbus/system_bus_socket` literally and its image has
no `/var/run`, so the mount must land on that path rather than on `/run`. Give the host path
unresolved, since `/var/run` is itself a symlink to `/run`.

node_exporter runs unprivileged, so systemd answers read-only queries over the bus and refuses
anything else. Mounting the socket read-only is fine: the kernel exempts sockets from the
read-only mount check, so `connect()` still succeeds.

### Verifying

```bash
ls -l /var/lib/prometheus/node-exporter/            # apt.prom and snap.prom
systemctl list-timers node-exporter-textfile.timer

curl -s localhost:9100/metrics | grep -E \
  "apt_upgrades|apt_periodic|snap_refresh_available|node_reboot_required|node_watchdog_present"
curl -s localhost:9100/metrics | grep -c node_systemd_unit_state   # > 0
```

A zero count for `node_systemd_unit_state` means the systemd collector could not reach the
socket; check `kubectl logs` for the node_exporter pod.
