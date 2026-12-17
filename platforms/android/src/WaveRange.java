package app.beatroom.practice.internal;

import java.io.*;
import java.util.regex.*;

/** Bound WebView's seek reads to exactly one byte interval, including suffix requests. */
final class WaveRange extends FilterInputStream {
  final long start, end, size;
  private long remaining;

  static WaveRange open(File file, String range) throws IOException {
    long size = file.length(), start = 0, end = size - 1;
    if (range != null) {
      Matcher match = Pattern.compile("bytes=([0-9]{0,15})-([0-9]{0,15})").matcher(range);
      if (!match.matches()) return null;
      String a = match.group(1), b = match.group(2);
      if (a.isEmpty()) {
        if (b.isEmpty()) return null;
        start = Math.max(0, size - Long.parseLong(b));
      } else {
        start = Long.parseLong(a);
        if (!b.isEmpty()) end = Math.min(end, Long.parseLong(b));
      }
      if (start > end) return null;
    }
    FileInputStream stream = new FileInputStream(file);
    try {
      stream.getChannel().position(start);
      return new WaveRange(stream, start, end, size);
    } catch (IOException error) {
      stream.close();
      throw error;
    }
  }

  private WaveRange(InputStream stream, long start, long end, long size) {
    super(stream);
    this.start = start;
    this.end = end;
    this.size = size;
    remaining = end - start + 1;
  }

  @Override public int read() throws IOException {
    if (remaining == 0) return -1;
    int b = in.read();
    if (b != -1) remaining--;
    return b;
  }

  @Override public int read(byte[] b, int off, int len) throws IOException {
    if (remaining == 0) return -1;
    int n = in.read(b, off, (int) Math.min(len, remaining));
    if (n > 0) remaining -= n;
    return n;
  }

  @Override public int available() throws IOException {
    return (int) Math.min(remaining, in.available());
  }

  @Override public long skip(long n) throws IOException {
    long skipped = in.skip(Math.min(remaining, n));
    remaining -= skipped;
    return skipped;
  }
}
