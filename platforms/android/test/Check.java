package app.beatroom.practice.internal;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;

import static app.beatroom.practice.internal.Documents.*;

/** JVM-only integration checks against exports produced by the desktop writer. */
public final class Check {
  private final File work, root;
  private int assertions;
  private static final long FREE = 4L * 1024 * Brp.MiB;
  private static final Brp.Sync HOST = folder -> { assert folder.isDirectory(); };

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
    return Brp.install(new ByteArrayInputStream(bytes), root, FREE, HOST);
  }

  private void reject(String message, byte[] bytes, long available) throws IOException {
    int count = root.list().length;
    try {
      Brp.install(new ByteArrayInputStream(bytes), root, available, HOST);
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
    Brp.recover(root, HOST);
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
    storage(lesson);
    repair(lesson, id, project);
    recoveryIsolation(id, project, demo, original);
    assert Brp.usable(root, original) && Brp.snapshot(new ByteArrayInputStream(demo)).equals(original);
    assert Arrays.equals(lesson, bytes("NightRide.beatroom"));
    pass("independent demo, snapshot identities and original archive retained");
    System.out.println("1.." + assertions);
  }

  // Exercise the upper boundary without consuming gigabytes of phone or host storage.
  private void storage(byte[] lesson) throws IOException {
    int length = ByteBuffer.wrap(lesson).order(ByteOrder.LITTLE_ENDIAN).getInt(4);
    Map<String, Object> manifest = read(Arrays.copyOfRange(lesson, 40, 40 + length));
    List<?> files = array(manifest.get("files"));
    for (Object track : files.subList(files.size() - 3, files.size())) {
      object(track).put("size", 1023L * Brp.MiB);
    }
    ByteArrayOutputStream encoded = new ByteArrayOutputStream();
    encode(encoded, manifest);
    byte[] body = encoded.toByteArray();
    byte[] digest;
    try { digest = MessageDigest.getInstance("SHA-256").digest(body); }
    catch (NoSuchAlgorithmException e) { throw new AssertionError(e); }
    byte[] header = ByteBuffer.allocate(40 + body.length).put(lesson, 0, 4)
        .order(ByteOrder.LITTLE_ENDIAN).putInt(body.length).put(digest).put(body).array();
    int before = root.list().length;
    for (long free : new long[]{0L, 2_000_000_000L, 3072L * Brp.MiB, FREE}) {
      try {
        Brp.install(new ByteArrayInputStream(header), root, free, HOST);
        throw new AssertionError("missing body");
      } catch (Brp.Invalid e) {
        assert free < FREE && e.getMessage().contains("空间不足");
      } catch (EOFException truncated) {
        assert free == FREE;
      }
      assert root.list().length == before;
    }
    pass("3069 MiB declared media, three space failures and missing body with adequate space");
  }

  private void interrupt(byte[] lesson, File failAt) throws IOException {
    IOException stop = new IOException("simulated directory sync failure");
    try {
      Brp.install(new ByteArrayInputStream(lesson), root, FREE, folder -> {
        if (folder.equals(failAt)) throw stop;
      });
      throw new AssertionError("did not interrupt");
    } catch (IOException e) {
      assert e == stop;
    }
  }

  private void repair(byte[] lesson, String id, byte[] project) throws IOException {
    File folder = new File(root, id), pending = new File(root, ".repair-" + id);
    File score = new File(folder, "project.json"), label = new File(folder, "title.txt");
    File input = new File(folder, "input.wav"), drums = new File(folder, "drums.wav");
    File seal = new File(folder, "checksums");
    byte[] expectedTrack = Files.readAllBytes(drums.toPath());
    byte[] expectedTitle = Files.readAllBytes(label.toPath());
    byte[] expectedSeal = Files.readAllBytes(seal.toPath());
    long stamp = input.lastModified();
    assert Brp.usable(root, id);
    Brp.Sync noWrites = path -> { throw new AssertionError("unexpected update"); };
    assert Brp.install(new ByteArrayInputStream(lesson), root, 0, noWrites).equals(id);
    Files.delete(seal.toPath());
    assert Brp.usable(root, id);
    assert Brp.install(new ByteArrayInputStream(lesson), root, 0, noWrites).equals(id);
    assert !seal.exists();
    pass("healthy current and legacy snapshots need no duplicate storage");

    assert !legacyProject(score, "another snapshot");
    Files.write(score.toPath(), Arrays.copyOf(project, project.length - 1));
    assert !Brp.usable(root, id);
    pass("legacy identity and truncated JSON are checked before opening");

    Files.write(score.toPath(), new byte[0]);
    assert !Brp.usable(root, id);
    reject("damaged destination and insufficient repair space", lesson, 1);
    reject("bad last track cannot publish a repair", bytes("NightRide-damaged.beatroom"), FREE);
    assert score.length() == 0 && !pending.exists() && !seal.exists();
    assert Brp.install(new ByteArrayInputStream(lesson), root, 9L * Brp.MiB, HOST).equals(id);
    assert Brp.usable(root, id) && Arrays.equals(project, Files.readAllBytes(score.toPath()));
    assert input.lastModified() == stamp && Arrays.equals(expectedSeal, Files.readAllBytes(seal.toPath()));
    pass("empty legacy JSON repaired under original key without copying healthy tracks");

    byte[] changed = project.clone();
    changed[0] ^= 1;
    Files.write(score.toPath(), changed);
    assert !Brp.usable(root, id);
    Files.delete(label.toPath());
    Files.write(drums.toPath(), new byte[]{1});
    interrupt(lesson, root);
    assert pending.isDirectory() && !Brp.usable(root, id) && !label.exists() && drums.length() == 1;
    assert !new File(pending, "input.wav").exists() && !new File(pending, "drumless.wav").exists();
    Files.move(new File(pending, "drums.wav").toPath(), drums.toPath(), StandardCopyOption.REPLACE_EXISTING);
    Brp.recover(root, HOST);
    assert Brp.usable(root, id) && !pending.exists();
    assert Arrays.equals(expectedTrack, Files.readAllBytes(drums.toPath()));
    assert Arrays.equals(expectedTitle, Files.readAllBytes(label.toPath()));
    assert Arrays.equals(project, Files.readAllBytes(score.toPath()));
    pass("sealed repair resumes between swaps, restores title, truncated audio and same-size JSON");

    byte[] flipped = expectedTrack.clone();
    flipped[flipped.length - 1] ^= 1;
    Files.write(drums.toPath(), flipped);
    interrupt(lesson, folder);
    assert !Brp.usable(root, id) && pending.isDirectory();
    Brp.recover(root, HOST);
    Brp.recover(root, HOST);
    assert Brp.usable(root, id) && !pending.exists();
    assert Arrays.equals(expectedTrack, Files.readAllBytes(drums.toPath()));
    pass("reimport detects same-size audio damage, interrupted commit can finish twice");

    Files.write(seal.toPath(), new byte[0]);
    assert !Brp.usable(root, id);
    assert install(lesson).equals(id) && Brp.usable(root, id);
    assert Arrays.equals(expectedSeal, Files.readAllBytes(seal.toPath()));
    pass("broken receipt rebuilt from a fully verified package");

    assert pending.mkdir();
    Brp.recover(root, HOST);
    assert Brp.usable(root, id) && !pending.exists();
    pass("restart between final receipt move and directory cleanup");

    Files.delete(drums.toPath());
    Files.delete(label.toPath());
    interrupt(lesson, root);
    Files.write(new File(pending, "title.txt").toPath(), new byte[]{1});
    Brp.recover(root, HOST);
    assert !drums.exists() && !label.exists() && !pending.exists();
    assert !Brp.usable(root, id) && input.lastModified() == stamp;
    assert install(lesson).equals(id) && Brp.usable(root, id);
    assert Arrays.equals(expectedTrack, Files.readAllBytes(drums.toPath()));
    assert Arrays.equals(project, Files.readAllBytes(score.toPath()));
    pass("damaged pending set is isolated before any file swap, clean retry succeeds");
  }

  private void recoveryIsolation(String id, byte[] project, byte[] demo, String original) throws IOException {
    File folder = new File(root, id), pending = new File(root, ".repair-" + id);
    Files.move(folder.toPath(), pending.toPath());
    assert folder.createNewFile(); // Transient conflict on this one destination.
    Brp.recover(root, HOST);
    assert pending.isDirectory() && folder.isFile() && !Brp.usable(root, id);
    assert Brp.usable(root, original) && install(demo).equals(original);
    assert Arrays.equals(project, Files.readAllBytes(new File(pending, "project.json").toPath()));
    pass("a blocked repair is retained without blocking the demo or another import");

    Files.delete(folder.toPath());
    Brp.recover(root, HOST);
    assert !pending.exists() && Brp.usable(root, id);
    assert Arrays.equals(project, Files.readAllBytes(new File(folder, "project.json").toPath()));
    pass("publish a verified complete repair directory when the destination disappeared");

    Files.move(folder.toPath(), pending.toPath());
    Files.delete(new File(pending, "title.txt").toPath());
    Brp.recover(root, HOST);
    assert !folder.exists() && !pending.exists() && !Brp.usable(root, id);
    assert Brp.usable(root, original) && install(bytes("NightRide.beatroom")).equals(id);
    pass("an incomplete repair cannot be published into a missing destination");
  }

  public static void main(String[] args) throws Exception {
    if (!Check.class.desiredAssertionStatus() || args.length != 1) throw new IllegalArgumentException();
    new Check(new File(args[0])).run();
  }
}
