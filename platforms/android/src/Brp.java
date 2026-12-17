package app.beatroom.practice.internal;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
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

  static String install(InputStream source, File root, long available) throws IOException {
    DataInputStream in = new DataInputStream(new BufferedInputStream(source, 65_536));
    Brp index = new Brp(in);
    File destination = new File(root, index.key);
    boolean duplicate = destination.isDirectory();
    if (!duplicate && available < index.media + 2 * index.docs + 8L * MiB) {
      throw new Invalid("设备空间不足，已有歌曲和原文件均已保留。请腾出空间后重试。");
    }
    File stage = duplicate ? null : Files.createTempDirectory(root.toPath(), ".incoming-").toFile();
    try {
      index.unpack(in, stage);
      if (stage != null) Files.move(stage.toPath(), destination.toPath());
      return index.key;
    } finally {
      if (stage != null && stage.isDirectory()) discard(stage);
    }
  }

  // Only called from the single import executor, including once after process death.
  static void recover(File root) {
    File[] stages = root.listFiles(f -> f.isDirectory() && f.getName().startsWith(".incoming-"));
    if (stages != null) for (File stage : stages) discard(stage);
  }

  private static void discard(File stage) {
    for (String name : TRACKS) new File(stage, name).delete();
    new File(stage, "project.json").delete();
    new File(stage, "title.txt").delete();
    stage.delete();
  }

  private void unpack(DataInputStream in, File stage) throws IOException {
    Score score = new Score(duration);
    byte[] buffer = new byte[65_536];
    for (int i = 0; i < files.size(); i++) {
      Map<String, Object> file = object(files.get(i));
      String name = text(file.get("name"));
      long remaining = positive(file.get("size"), MAX);
      String expected = text(file.get("sha"));
      MessageDigest digest = hash();
      if (i < files.size() - 3) {
        byte[] json = new byte[(int) remaining];
        in.readFully(json);
        require(hex(digest.digest(json)).equals(expected));
        score.record(name, read(json));
      } else {
        boolean first = true;
        try (FileOutputStream out = stage == null ? null : new FileOutputStream(new File(stage, name))) {
          while (remaining > 0) {
            int n = (int) Math.min(buffer.length, remaining);
            in.readFully(buffer, 0, n);
            if (first) checkWave(buffer, n, remaining, duration);
            first = false;
            digest.update(buffer, 0, n);
            if (out != null) out.write(buffer, 0, n);
            remaining -= n;
          }
          require(hex(digest.digest()).equals(expected));
        }
      }
    }
    require(in.read() == -1);
    if (stage != null) {
      save(new File(stage, "project.json"), score.project(key, info));
      Files.write(new File(stage, "title.txt").toPath(),
          Collections.singletonList(title(info.get("title")) + " · r" + score.revision));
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
