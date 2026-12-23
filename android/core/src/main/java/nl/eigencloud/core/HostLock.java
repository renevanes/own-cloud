package nl.eigencloud.core;

/** Port of hostLock() and CONTAINER_LOCK in src/cluster/cloudinit.ts: how a new server and its containers are locked down. */
final class HostLock {
    private HostLock() {}

    /** Security level of the server itself (in updater.json); 1 = made before this class existed. */
    static final int LEVEL = 2;

    /** Compose lines: no privileges except listening on a low port. */
    static final String CONTAINER = "    cap_drop: [ALL]\n"
            + "    cap_add: [NET_BIND_SERVICE]\n"
            + "    security_opt: [\"no-new-privileges:true\"]\n";

    /** SSH off (unless there is a key), automatic security updates, stricter kernel settings, limited logs. */
    static final String HOST = "cat > /etc/sysctl.d/90-eigen.conf <<'EOF'\n"
            + "kernel.dmesg_restrict=1\n"
            + "kernel.kptr_restrict=2\n"
            + "kernel.kexec_load_disabled=1\n"
            + "kernel.unprivileged_bpf_disabled=1\n"
            + "kernel.yama.ptrace_scope=2\n"
            + "net.core.bpf_jit_harden=2\n"
            + "net.ipv4.tcp_syncookies=1\n"
            + "net.ipv4.conf.all.accept_redirects=0\n"
            + "net.ipv4.conf.default.accept_redirects=0\n"
            + "net.ipv4.conf.all.send_redirects=0\n"
            + "net.ipv4.conf.all.accept_source_route=0\n"
            + "net.ipv6.conf.all.accept_redirects=0\n"
            + "net.ipv6.conf.default.accept_redirects=0\n"
            + "EOF\n"
            + "sysctl --system >/dev/null || true\n"
            + "cat > /etc/apt/apt.conf.d/52eigen <<EOF\n"
            + "APT::Periodic::Update-Package-Lists \"1\";\n"
            + "APT::Periodic::Unattended-Upgrade \"1\";\n"
            + "Unattended-Upgrade::Origins-Pattern { \"origin=Docker\"; };\n"
            + "Unattended-Upgrade::Remove-Unused-Kernel-Packages \"true\";\n"
            + "Unattended-Upgrade::Automatic-Reboot \"true\";\n"
            + "Unattended-Upgrade::Automatic-Reboot-WithUsers \"true\";\n"
            + "Unattended-Upgrade::Automatic-Reboot-Time \"0$((RANDOM % 4)):$((RANDOM % 50 + 10))\";\n"
            + "EOF\n"
            + "mkdir -p /etc/docker\n"
            + "cat > /etc/docker/daemon.json <<'EOF'\n"
            + "{ \"log-driver\": \"local\", \"log-opts\": { \"max-size\": \"10m\", \"max-file\": \"3\" }, \"live-restore\": true, \"no-new-privileges\": true }\n"
            + "EOF\n"
            + "if [ -s /root/.ssh/authorized_keys ]; then\n"
            + "  printf 'PasswordAuthentication no\\nKbdInteractiveAuthentication no\\nPermitRootLogin prohibit-password\\n' > /etc/ssh/sshd_config.d/00-eigen.conf\n"
            + "  systemctl try-restart ssh || true\n"
            + "  ufw limit 22/tcp\n"
            + "else\n"
            + "  systemctl disable --now ssh.socket ssh.service || true\n"
            + "fi\n";
}
