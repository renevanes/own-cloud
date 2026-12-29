/*
 * Het hok: start een programma dat nergens bij kan behalve bij wat het nodig heeft. Voor de browser van de webtaken (src/webtaken/browser.ts).
 *   hok <werkmap> <poort> <programma> [opties...]
 * Een browser schermt zichzelf normaal af met rechten die een server van Eigen Cloud bewust niet geeft (CONTAINER_LOCK in cluster/cloudinit.ts).
 * Dit doet het zonder die rechten: Landlock (bestanden en poorten) en seccomp (soorten verbindingen). Lukt een van beide niet, dan start er niets.
 *   - lezen: alleen programma's, lettertypen en /proc; schrijven: alleen de werkmap en gedeeld geheugen;
 *   - verbinden: alleen met één poort, die van de poortwachter (poortwachter.ts); niet luisteren, geen UDP, geen andere soorten netwerk.
 * Uitgang 71: deze server kan het niet. 72: er ging iets mis.
 */
#define _GNU_SOURCE
#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/audit.h>
#include <linux/capability.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

#define KAN_NIET 71
#define MIS 72

/* Zelf opgeschreven: de kopbestanden van het systeem waarop dit gebouwd wordt kunnen ouder zijn. */
#define L_CREATE 444
#define L_ADD 445
#define L_RESTRICT 446
struct l_ruleset { uint64_t fs, net, scoped; };
struct l_pad { uint64_t mag; int32_t fd; } __attribute__((packed));
struct l_poort { uint64_t mag, poort; };
enum { F_EXEC = 1, F_WRITE = 2, F_READ = 4, F_DIR = 8, F_ALLES_V3 = (1 << 15) - 1, F_IOCTL = 1 << 15, N_BIND = 1, N_CONNECT = 2, S_UNIX = 1, S_SIGNAAL = 2 };

static void stop(int code, const char *wat) { fprintf(stderr, "hok: %s: %s\n", wat, strerror(errno)); _exit(code); }

static void pad(int set, const char *naam, uint64_t mag) {
  int fd = open(naam, O_PATH | O_CLOEXEC);
  if (fd < 0) { if (errno == ENOENT) return; stop(MIS, naam); }
  struct stat s; if (fstat(fd, &s)) stop(MIS, naam);
  if (!S_ISDIR(s.st_mode)) mag &= F_EXEC | F_WRITE | F_READ | (1 << 14) | F_IOCTL; /* 14 = afkappen */
  struct l_pad p = { mag, fd };
  if (syscall(L_ADD, set, 1, &p, 0)) stop(MIS, naam);
  close(fd);
}

/* Alle beheerdersrechten weg, ook die een volgend programma zou terugkrijgen. */
static void zonderRechten(void) {
  for (int i = 0; i < 64; i++) prctl(PR_CAPBSET_DROP, i, 0, 0, 0);
  struct __user_cap_header_struct kop = { _LINUX_CAPABILITY_VERSION_3, 0 }; struct __user_cap_data_struct leeg[2]; memset(leeg, 0, sizeof leeg);
  if (syscall(__NR_capset, &kop, leeg)) stop(KAN_NIET, "rechten");
}

/*
 * In /proc staan van elk programma de instellingen waarmee het startte, en bij de cloud zijn dat ook sleutels. Landlock houdt lezen daarvan niet tegen.
 * Wie minder rechten heeft dan het andere programma mag er niet bij, en hier zijn ze allemaal weg. Dit kijkt of dat echt zo is; anders start de browser niet.
 */
static void nietsTeLezen(void) {
  DIR *d = opendir("/proc"); if (!d) stop(KAN_NIET, "/proc");
  for (struct dirent *e; (e = readdir(d));) {
    if (!isdigit((unsigned char)*e->d_name) || atoi(e->d_name) == getpid()) continue;
    char naam[64], c; snprintf(naam, sizeof naam, "/proc/%.20s/environ", e->d_name);
    int fd = open(naam, O_RDONLY | O_CLOEXEC); if (fd < 0) continue;
    ssize_t r = read(fd, &c, 1); close(fd);
    if (r > 0) { fprintf(stderr, "hok: de instellingen van programma %.20s zijn te lezen\n", e->d_name); _exit(KAN_NIET); }
  }
  closedir(d);
}

int main(int n, char **a) {
  if (n < 4) { fprintf(stderr, "hok <werkmap> <poort> <programma> [opties]\n"); return MIS; }
  long poort = strtol(a[2], NULL, 10); if (poort < 1 || poort > 65535) { fprintf(stderr, "hok: poort\n"); return MIS; }
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) stop(KAN_NIET, "no_new_privs");

  zonderRechten();

  long abi = syscall(L_CREATE, NULL, 0, 1);
  if (abi < 4) { if (abi >= 0) errno = ENOSYS; stop(KAN_NIET, "landlock"); } /* 4 = ook poorten, vanaf Linux 6.7 */
  struct l_ruleset r = { F_ALLES_V3 | (abi >= 5 ? F_IOCTL : 0), N_BIND | N_CONNECT, abi >= 6 ? S_UNIX | S_SIGNAAL : 0 };
  int set = syscall(L_CREATE, &r, abi >= 6 ? sizeof r : offsetof(struct l_ruleset, scoped), 0);
  if (set < 0) stop(KAN_NIET, "landlock");
  const uint64_t lees = F_EXEC | F_READ | F_DIR, alles = r.fs & ~(uint64_t)F_EXEC;
  static const char *LEZEN[] = { "/usr", "/lib", "/lib64", "/bin", "/opt", "/etc/fonts", "/etc/ld.so.cache", "/etc/ld.so.conf", "/etc/ld.so.conf.d", "/etc/chromium.d", "/etc/ssl",
    "/proc", "/sys/devices/system/cpu", "/dev/urandom", "/dev/random", "/dev/zero" };
  for (size_t i = 0; i < sizeof LEZEN / sizeof *LEZEN; i++) pad(set, LEZEN[i], lees);
#ifdef PROEF_LEZEN /* alleen voor de proeven (test/helpers/webbrowser.ts): daar staat de browser in een map van Playwright */
  pad(set, PROEF_LEZEN, lees);
#endif
  pad(set, "/dev/null", F_READ | F_WRITE); pad(set, "/dev/shm", alles); pad(set, a[1], alles);
  struct l_poort q = { N_CONNECT, (uint64_t)poort };
  if (syscall(L_ADD, set, 2, &q, 0)) stop(MIS, "poort");
  if (syscall(L_RESTRICT, set, 0)) stop(KAN_NIET, "landlock");
  close(set);
  nietsTeLezen();

#if defined(__x86_64__)
#define ARCH AUDIT_ARCH_X86_64
#elif defined(__aarch64__)
#define ARCH AUDIT_ARCH_AARCH64
#else
#error "onbekende processor"
#endif
#define NEE (SECCOMP_RET_ERRNO | EPERM)
#define LAAD(veld) BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, veld))
#define WEIGER(nr) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, nr, 0, 1), BPF_STMT(BPF_RET | BPF_K, NEE)
  struct sock_filter f[] = {
    LAAD(arch), BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARCH, 1, 0), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
    LAAD(nr),
#if defined(__x86_64__)
    BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 0x40000000, 0, 1), BPF_STMT(BPF_RET | BPF_K, NEE), /* de x32-ingang */
#endif
    WEIGER(__NR_ptrace), WEIGER(__NR_process_vm_readv), WEIGER(__NR_process_vm_writev), WEIGER(425), WEIGER(426), WEIGER(427), /* io_uring */
    WEIGER(__NR_bpf), WEIGER(__NR_perf_event_open), WEIGER(__NR_userfaultfd), WEIGER(__NR_keyctl), WEIGER(__NR_add_key), WEIGER(__NR_request_key), WEIGER(438) /* pidfd_getfd */,
    /* Een verbinding maken: intern (UNIX) mag, en TCP. Al het andere niet: geen UDP, geen netlink, geen ruwe pakketjes. */
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_socket, 1, 0), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
    LAAD(args[0]), BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, AF_UNIX, 5, 0), BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, AF_INET, 1, 0), BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, AF_INET6, 0, 4),
    LAAD(args[1]), BPF_STMT(BPF_ALU | BPF_AND | BPF_K, 0xf), BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SOCK_STREAM, 0, 1),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW), BPF_STMT(BPF_RET | BPF_K, NEE),
  };
  struct sock_fprog prog = { sizeof f / sizeof *f, f };
  if (syscall(__NR_seccomp, SECCOMP_SET_MODE_FILTER, 0, &prog)) stop(KAN_NIET, "seccomp");

  execv(a[3], a + 3);
  stop(MIS, a[3]);
}
