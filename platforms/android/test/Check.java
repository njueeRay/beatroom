package app.beatroom.practice.internal;

import java.io.*;
import java.nio.file.Files;
import java.util.*;

import static app.beatroom.practice.internal.Documents.*;

/** JVM-only integration checks against exports produced by the desktop writer. */
public final class Check {
  private final File work, root;
  private int assertions;
  private static final long FREE = 4L * 1024 * Brp.MiB;

  private Check(File work) {
    this.work = work;
    root = new File(work, "phone");
    assert root.mkdir();
  }

  private byte[] bytes(String file) throws IOException {
    return Files.readAllBytes(new File(work, file).toPath());
  }

  private void pass(String message) {
    System.out.println("ok " + (++assertions) + " - " + message);
  }

  private String install(byte[] bytes) throws IOException {
    return Brp.install(new ByteArrayInputStream(bytes), root, FREE);
  }

  private void reject(String message, byte[] bytes, long available) throws IOException {
    int count = root.list().length;
    try {
      Brp.install(new ByteArrayInputStream(bytes), root, available);
      throw new AssertionError(message);
    } catch (IOException expected) {
      assert root.list().length == count;
      pass(message);
    }
  }

  private void run() throws IOException {
    File stray = new File(root, ".incoming-1");
    assert stray.mkdir();
    assert new File(stray, "input.wav").createNewFile();
    Brp.recover(root);
    assert !stray.exists();
    pass("recover interrupted staging");
    byte[] demo = bytes("assets/demo.beatroom"), lesson = bytes("NightRide.beatroom");
    String original = install(demo);
    assert Brp.id(original);
    pass("offline demo");
    reject("low space", lesson, 1);
    reject("light archive", bytes("NightRide-light.beatroom"), FREE);
    reject("damaged last track", bytes("NightRide-damaged.beatroom"), FREE);
    reject("truncation", Arrays.copyOf(lesson, lesson.length - 1), FREE);
    reject("extra bytes", Arrays.copyOf(lesson, lesson.length + 1), FREE);
    byte[] broken = lesson.clone();
    broken[8] ^= 1;
    reject("manifest digest", broken, FREE);
    for (String file : new String[]{"name","revision","beat","wave","bookmark"}) {
      reject("valid digest with invalid " + file, bytes(file + ".brp"), FREE);
    }

    String id = install(lesson);
    assert !original.equals(id) && root.list().length == 2;
    File folder = new File(root, id);
    byte[] project = Files.readAllBytes(new File(folder, "project.json").toPath());
    Map<String, Object> data = read(project);
    assert data.get("projectId").equals(id) && !id.equals(data.get("sourceHint"));
    assert object(data.get("tracks")).size() == 3 && object(data.get("capabilities")).values().stream().allMatch(Boolean.FALSE::equals);
    Map<String, Object> edits = object(data.get("edits"));
    assert number(edits.get("revision")) == 2 && array(edits.get("annotations")).size() == 9;
    assert array(edits.get("sticking")).size() == 1 && array(edits.get("bars")).size() == 8;
    Map<String, Object> practice = object(data.get("practice"));
    assert Boolean.TRUE.equals(practice.get("loop")) && "0.75".equals(practice.get("speed"));
    assert array(practice.get("bookmarks")).size() == 1 && "drums".equals(practice.get("track"));
    pass("read-only project, timing, hands, lyrics, 75% loop, drums and bookmark");
    assert install(lesson).equals(id) && root.list().length == 2;
    reject("recheck duplicate", bytes("NightRide-damaged.beatroom"), FREE);
    assert Arrays.equals(project, Files.readAllBytes(new File(folder, "project.json").toPath()));
    assert Arrays.equals(lesson, bytes("NightRide.beatroom"));
    pass("stable snapshot identity, unchanged private project and source");

    for (String track : Brp.TRACKS) {
      File file = new File(folder, track);
      byte[] entire = Files.readAllBytes(file.toPath());
      try (WaveRange range = WaveRange.open(file, "bytes=1024-2063");
           WaveRange tail = WaveRange.open(file, "bytes=-200");
           WaveRange rest = WaveRange.open(file, "bytes=4096-")) {
        assert Arrays.equals(range.readAllBytes(), Arrays.copyOfRange(entire, 1024, 2064));
        assert Arrays.equals(tail.readAllBytes(), Arrays.copyOfRange(entire, entire.length - 200, entire.length));
        assert rest.available() == entire.length - 4096;
        assert WaveRange.open(file, "bytes=1-0") == null;
        assert WaveRange.open(file, "bytes=9999999999999-") == null;
        pass(track + " bounded media ranges");
      }
    }
    System.out.println("1.." + assertions);
  }

  public static void main(String[] args) throws Exception {
    if (!Check.class.desiredAssertionStatus() || args.length != 1) throw new IllegalArgumentException();
    new Check(new File(args[0])).run();
  }
}
