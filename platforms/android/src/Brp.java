package app.beatroom.practice.internal;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;
import java.util.regex.*;

import static app.beatroom.practice.internal.Documents.*;

/** One pass over the source. Only validated scores and playable tracks are published. */
final class Brp {
  static final int MiB = 1024 * 1024;
  static final String[] TRACKS = {"input.wav", "drums.wav", "drumless.wav"};
  private static final String[] SCORES = {"timeline.json", "events.json", "edits.json"};
  private static final String[] STORED = {TRACKS[0], TRACKS[1], TRACKS[2], "title.txt", "project.json"};
  private static final String SEAL = "checksums";
  private static final String REPAIR = ".repair-";
  private static final Pattern HISTORY = Pattern.compile("edits-r([1-9][0-9]{0,8})\\.json");
  private static final long MAX = 3072L * MiB;

  static final class Invalid extends IOException {
    Invalid(String reason) { super(reason); }
  }

  static void require(boolean valid) throws Invalid {
    if (!valid) throw new Invalid("整曲包数据不完整或不兼容，请在电脑上重新导出。");
  }

  static boolean id(String value) {
    return value != null && value.matches("[0-9a-f]{64}");
  }

  static String title(Object value) throws IOException {
    String name = text(value);
    require(!name.trim().isEmpty() && name.length() <= 80
        && !Pattern.compile("[\\p{Cc}\\p{Cs}\u202a-\u202e\u2066-\u2069]").matcher(name).find());
    return name;
  }

  private static MessageDigest hash() {
    try { return MessageDigest.getInstance("SHA-256"); }
    catch (NoSuchAlgorithmException e) { throw new AssertionError(e); }
  }

  private static String hex(byte[] bytes) {
    StringBuilder result = new StringBuilder(64);
    for (byte b : bytes) result.append(Integer.toHexString(256 + (b & 255)).substring(1));
    return result.toString();
  }

  private final Map<String, Object> info;
  private final List<?> files;
  private final String key;
  private final double duration;
  private long media, docs;

  private Brp(DataInputStream in) throws IOException {
    require(in.readInt() == 0x42525031);
    int n = Integer.reverseBytes(in.readInt());
    require(n > 0 && n <= 4 * MiB);
    byte[] token = new byte[32], json = new byte[n];
    in.readFully(token);
    in.readFully(json);
    require(MessageDigest.isEqual(token, hash().digest(json)));
    key = hex(token); // Separate device progress for different snapshots of one source.
    info = read(json);
    require(number(info.get("version")) == 1 && id(text(info.get("song"))));
    if (Boolean.FALSE.equals(info.get("media"))) {
      throw new Invalid("轻量包没有音轨。请在电脑上选择包含三条音轨的完整备份。");
    }
    require(Boolean.TRUE.equals(info.get("media")) && info.get("favorite") instanceof Boolean);
    require(info.get("demo") == null || info.get("demo") instanceof Boolean);
    title(info.get("title"));
    duration = number(info.get("duration"));
    require(duration > 0 && (info.get("bpm") == null || number(info.get("bpm")) > 0));
    files = array(info.get("files"));
    require(files.size() >= 5 && files.size() <= 262);
    int last = 0;
    for (int i = 0; i < files.size(); i++) {
      Map<String, Object> file = object(files.get(i));
      String name = text(file.get("name"));
      require(id(text(file.get("sha"))));
      long size = positive(file.get("size"), MAX);
      int audio = i - (files.size() - 3);
      if (audio >= 0) {
        require(name.equals(TRACKS[audio]));
        media += size;
      } else {
        require(size <= 4 * MiB);
        docs += size;
        if (i <= 2) require(name.equals(SCORES[i]));
        else {
          Matcher match = HISTORY.matcher(name);
          require(match.matches());
          int revision = Integer.parseInt(match.group(1));
          require(revision > last);
          last = revision;
        }
      }
    }
    require(docs <= 64 * MiB && media + docs <= MAX);
    Score.validatePractice(info, duration);
  }

  // Directory sync is platform-specific. The Android host supplies Os.fsync.
  interface Sync { void directory(File folder) throws IOException; }

  private static final class Fingerprint extends OutputStream {
    final MessageDigest digest = hash();
    long length;

    @Override public void write(int b) { digest.update((byte) b); length++; }
    @Override public void write(byte[] data, int off, int count) {
      digest.update(data, off, count);
      length += count;
    }
  }

  // A receipt only describes the fixed app-private filenames. It contains no paths
  // from the source package and is never trusted without the snapshot identity.
  private static final class Receipt {
    final long[] sizes = new long[STORED.length];
    final String[] hashes = new String[STORED.length];

    Receipt() {}

    Receipt(File directory, String key) throws IOException {
      File file = new File(directory, SEAL);
      require(regular(file) && file.length() <= 1024);
      String[] lines = new String(Files.readAllBytes(file.toPath()), StandardCharsets.US_ASCII).split("\n", -1);
      require(lines.length == STORED.length + 2 && key.equals(lines[0]));
      for (int i = 0; i < STORED.length; i++) {
        String[] entry = lines[i + 1].split(" ", -1);
        require(entry.length == 2 && entry[0].matches("[1-9][0-9]{0,9}") && id(entry[1]));
        sizes[i] = Long.parseLong(entry[0]);
        hashes[i] = entry[1];
      }
      require(encoded(key).equals(String.join("\n", lines)));
    }

    String encoded(String key) {
      StringBuilder data = new StringBuilder(key).append('\n');
      for (int i = 0; i < STORED.length; i++) {
        data.append(sizes[i]).append(' ').append(hashes[i]).append('\n');
      }
      return data.toString() + hex(hash().digest(data.toString().getBytes(StandardCharsets.US_ASCII)));
    }

    boolean matches(File file, int i, boolean verifyHash) throws IOException {
      if (!regular(file) || file.length() != sizes[i]) return false;
      if (!verifyHash) return true;
      MessageDigest digest = hash();
      byte[] block = new byte[65_536];
      try (FileInputStream in = new FileInputStream(file)) {
        for (int n; (n = in.read(block)) != -1;) digest.update(block, 0, n);
      }
      return hashes[i].equals(hex(digest.digest()));
    }
  }

  private static boolean regular(File file) {
    return Files.isRegularFile(file.toPath(), LinkOption.NOFOLLOW_LINKS);
  }

  // Avoid hashing gigabytes on every launch. Reimport always checks every byte.
  static boolean usable(File root, String key) throws IOException {
    if (!id(key)) return false;
    File directory = new File(root, key);
    if (!directory.isDirectory() || new File(root, REPAIR + key).exists()) return false;
    try {
      // Early builds did not store a receipt.
      Receipt receipt = new File(directory, SEAL).exists() ? new Receipt(directory, key) : null;
      for (int i = 0; i < STORED.length; i++) {
        File file = new File(directory, STORED[i]);
        if (receipt == null) {
          if (!regular(file) || file.length() == 0) return false;
        } else if (!receipt.matches(file, i, i >= TRACKS.length)) return false;
      }
      return receipt != null || legacyProject(new File(directory, "project.json"), key);
    } catch (Invalid damaged) { return false; }
  }

  static String install(InputStream source, File root, long available, Sync sync) throws IOException {
    DataInputStream in = new DataInputStream(new BufferedInputStream(source, 65_536));
    Brp index = new Brp(in);
    index.unpack(in, root, available, sync);
    return index.key;
  }

  static String snapshot(InputStream source) throws IOException {
    return new Brp(new DataInputStream(source)).key;
  }

  private static void move(File source, File target) throws IOException {
    Files.move(source.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE,
        StandardCopyOption.REPLACE_EXISTING);
  }

  private static void save(File file, byte[] data) throws IOException {
    try (FileOutputStream out = new FileOutputStream(file)) {
      out.write(data);
      out.getFD().sync();
    }
  }

  // A repair lives beside its destination. All candidate bytes are validated
  // together before the first swap. Missing staged files must already match in
  // the destination, including when recovering an interrupted series of moves.
  private static void finish(File pending, File target, Sync sync) throws IOException {
    Receipt receipt = new Receipt(pending, target.getName());
    if (Files.notExists(target.toPath(), LinkOption.NOFOLLOW_LINKS)) {
      for (int i = 0; i < STORED.length; i++) {
        require(receipt.matches(new File(pending, STORED[i]), i, true));
      }
      move(pending, target);
      sync.directory(target.getParentFile());
      return;
    }
    if (!Files.isDirectory(target.toPath(), LinkOption.NOFOLLOW_LINKS)) throw new IOException();
    boolean[] replace = new boolean[STORED.length];
    for (int i = 0; i < STORED.length; i++) {
      File next = new File(pending, STORED[i]);
      File current = new File(target, STORED[i]);
      if (next.exists()) {
        require(receipt.matches(next, i, true));
        replace[i] = !receipt.matches(current, i, true);
      } else require(receipt.matches(current, i, true));
    }
    for (int i = 0; i < STORED.length; i++) {
      if (replace[i]) move(new File(pending, STORED[i]), new File(target, STORED[i]));
    }
    sync.directory(target);
    move(new File(pending, SEAL), new File(target, SEAL));
    sync.directory(target);
    discard(pending);
    sync.directory(target.getParentFile());
  }

  // Only the serial import worker touches these folders. Unsealed input was
  // never committed. A sealed repair may have completed only some file swaps.
  static void recover(File root, Sync sync) throws IOException {
    File[] folders = root.listFiles(f -> Files.isDirectory(f.toPath(), LinkOption.NOFOLLOW_LINKS));
    if (folders == null) throw new IOException();
    for (File folder : folders) {
      String name = folder.getName();
      try {
        if (name.startsWith(".incoming-")) discard(folder);
        else if (name.startsWith(REPAIR) && id(name.substring(REPAIR.length()))) {
          recoverRepair(root, folder, name.substring(REPAIR.length()), sync);
        }
      } catch (IOException retryLater) {
        // A transient failure is local to this snapshot. Keep the remaining
        // repair files for the next scan and let unrelated songs open.
      }
    }
  }

  private static void recoverRepair(File root, File folder, String key, Sync sync) throws IOException {
    File target = new File(root, key);
    String[] remaining = folder.list();
    if (remaining == null) throw new IOException();
    if (remaining.length == 0) {
      // The receipt was the final move before a restart.
      if (target.isDirectory()) sync.directory(target);
      Files.delete(folder.toPath());
      sync.directory(root);
      return;
    }
    try {
      finish(folder, target, sync);
    } catch (Invalid damaged) {
      // Retain suspect data off the active path, allowing a fresh import.
      move(folder, new File(root, ".damaged-" + key + "-" + UUID.randomUUID()));
      sync.directory(root);
    }
  }

  private static void discard(File stage) throws IOException {
    for (String name : STORED) Files.deleteIfExists(new File(stage, name).toPath());
    Files.deleteIfExists(new File(stage, SEAL).toPath());
    Files.deleteIfExists(stage.toPath());
  }

  private void unpack(DataInputStream in, File root, long available, Sync sync) throws IOException {
    File target = new File(root, key);
    File pending = new File(root, REPAIR + key);
    if (pending.exists()) throw new Invalid("本机副本修复尚未完成，请检查设备空间后重试。");
    boolean existing = Files.isDirectory(target.toPath(), LinkOption.NOFOLLOW_LINKS);
    if (!existing) {
      require(!target.exists());
      checkSpace(available, media + 2 * docs);
    }
    Score score = new Score(duration);
    int firstTrack = files.size() - TRACKS.length;
    for (int i = 0; i < firstTrack; i++) {
      Map<String, Object> file = object(files.get(i));
      byte[] json = new byte[(int) positive(file.get("size"), MAX)];
      in.readFully(json);
      require(hex(hash().digest(json)).equals(file.get("sha")));
      score.record(text(file.get("name")), read(json));
    }

    Map<String, Object> project = score.project(key, info);
    Fingerprint fingerprint = new Fingerprint();
    encode(fingerprint, project);
    byte[] label = (title(info.get("title")) + " · r" + score.revision + "\n").getBytes(StandardCharsets.UTF_8);
    Receipt receipt = new Receipt();
    for (int i = 0; i < TRACKS.length; i++) {
      Map<String, Object> file = object(files.get(firstTrack + i));
      receipt.sizes[i] = positive(file.get("size"), MAX);
      receipt.hashes[i] = text(file.get("sha"));
    }
    receipt.sizes[3] = label.length;
    receipt.hashes[3] = hex(hash().digest(label));
    receipt.sizes[4] = fingerprint.length;
    receipt.hashes[4] = hex(fingerprint.digest.digest());

    boolean[] write = new boolean[STORED.length];
    long needed = 0;
    for (int i = 0; i < STORED.length; i++) {
      write[i] = !existing || !receipt.matches(new File(target, STORED[i]), i, true);
      if (write[i]) needed += receipt.sizes[i];
    }
    byte[] seal = receipt.encoded(key).getBytes(StandardCharsets.US_ASCII);
    File oldSeal = new File(target, SEAL);
    boolean badSeal = oldSeal.exists() && (!regular(oldSeal) || oldSeal.length() != seal.length
        || !Arrays.equals(Files.readAllBytes(oldSeal.toPath()), seal));
    boolean changed = needed != 0 || badSeal;
    if (changed) checkSpace(available, needed);
    File stage = changed ? Files.createTempDirectory(root.toPath(), ".incoming-").toFile() : null;
    try {
      for (int i = 0; i < TRACKS.length; i++) {
        File output = write[i] ? new File(stage, STORED[i]) : null;
        readTrack(in, output, receipt.sizes[i], receipt.hashes[i]);
      }
      require(in.read() == -1);
      if (stage == null) return;
      if (write[3]) save(new File(stage, STORED[3]), label);
      if (write[4]) {
        try (FileOutputStream out = new FileOutputStream(new File(stage, STORED[4]))) {
          encode(out, project);
          out.getFD().sync();
        }
      }
      save(new File(stage, SEAL), seal);
      sync.directory(stage);
      if (existing) {
        move(stage, pending);
        sync.directory(root);
        finish(pending, target, sync);
      } else {
        move(stage, target);
        sync.directory(root);
      }
    } finally {
      if (stage != null && stage.isDirectory()) discard(stage);
    }
  }

  private static void checkSpace(long available, long needed) throws Invalid {
    if (available < needed + 8L * MiB) {
      throw new Invalid("设备空间不足，已有歌曲和原文件均已保留。请腾出空间后重试。");
    }
  }

  private void readTrack(DataInputStream in, File file, long size, String expected) throws IOException {
    byte[] buffer = new byte[65_536];
    MessageDigest digest = hash();
    try (FileOutputStream out = file == null ? null : new FileOutputStream(file)) {
      for (long remaining = size; remaining > 0;) {
        int n = (int) Math.min(buffer.length, remaining);
        in.readFully(buffer, 0, n);
        if (remaining == size) checkWave(buffer, n, remaining, duration);
        digest.update(buffer, 0, n);
        if (out != null) out.write(buffer, 0, n);
        remaining -= n;
      }
      require(hex(digest.digest()).equals(expected));
      if (out != null) out.getFD().sync();
    }
  }

  private static void checkWave(byte[] prefix, int length, long size, double duration) throws IOException {
    ByteBuffer wave = ByteBuffer.wrap(prefix, 0, length).order(ByteOrder.LITTLE_ENDIAN);
    require(length >= 44 && wave.getInt(0) == 0x46464952 && wave.getInt(8) == 0x45564157
        && Integer.toUnsignedLong(wave.getInt(4)) + 8 == size);
    int stride = 0, rate = 0;
    for (long pos = 12; pos + 8 <= length;) {
      int at = (int) pos;
      int tag = wave.getInt(at);
      long n = Integer.toUnsignedLong(wave.getInt(at + 4));
      require(pos + n + 8 <= size);
      if (tag == 0x20746d66) { // fmt
        require(n >= 16 && at + 24 <= length);
        int format = wave.getShort(at + 8), channels = wave.getShort(at + 10);
        rate = wave.getInt(at + 12);
        stride = wave.getShort(at + 20);
        int bits = wave.getShort(at + 22);
        require((format == 1 && (bits == 8 || bits == 16 || bits == 24 || bits == 32)
            || format == 3 && bits == 32)
            && channels >= 1 && channels <= 32 && rate > 0 && stride == channels * bits / 8);
      } else if (tag == 0x61746164) { // data
        require(n > 0 && stride > 0 && n % stride == 0 && Math.abs((double) n / stride / rate - duration) <= 0.1);
        return;
      }
      pos += 8 + n + n % 2;
    }
    throw new Invalid("音轨格式或长度无效，请重新导出整曲。");
  }
}
