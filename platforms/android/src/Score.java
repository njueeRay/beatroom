package app.beatroom.practice.internal;

import java.io.IOException;
import java.util.*;

import static app.beatroom.practice.internal.Brp.require;
import static app.beatroom.practice.internal.Documents.*;

/** Project DTO for the shared score reader. The desktop remains the only score writer. */
final class Score {
  private static final List<String> KIT = Arrays.asList("kick", "snare", "tom", "hihat", "cymbal");
  private static final List<String> PARTS = Arrays.asList("original", "drums", "backing");
  private final Map<Double, Map<String, Object>> originals = new HashMap<>();
  private Map<String, Object> timeline, events, edits;
  private double length;
  private int first;
  long revision;

  Score(double duration) { length = duration; }

  void record(String name, Map<String, Object> doc) throws IOException {
    if (name.equals("timeline.json")) {
      double duration = number(doc.get("durationSeconds"));
      require(duration > 0 && Math.abs(duration - length) < 0.001);
      length = duration;
      timeline = doc;
      bars(array(doc.get("bars")), true);
    } else if (name.equals("events.json")) {
      events = hits(doc);
    } else {
      long rev = positive(doc.get("revision"), 999_999_999);
      if (name.equals("edits.json")) {
        edits = doc;
        revision = rev;
      } else require(rev < revision && name.equals("edits-r" + rev + ".json"));
      bars(array(doc.get("bars")), false);
      Map<String, Object> instruments = hits(doc);
      labels(doc, "annotations", false);
      labels(doc, "reviewMarkers", true);
      hands(doc, instruments);
    }
  }

  private void bars(List<?> rows, boolean base) throws IOException {
    require(!rows.isEmpty() && rows.size() <= 5000);
    double previous = 0;
    for (int i = 0; i < rows.size(); i++) {
      Map<String, Object> bar = object(rows.get(i));
      double index = number(bar.get("number"));
      if (base && i == 0) {
        require(index == 0 || index == 1);
        first = (int) index;
      }
      double start = number(bar.get("start")), end = number(bar.get("end"));
      require(index == first + i && start == previous && start < end && end <= length);
      previous = end;
      String signature = text(bar.get("timeSignature"));
      List<?> beats = array(bar.get("beats"));
      require(signature.matches("([1-9]|[12][0-9]|3[0-2])/4") && beats.size() <= 32);
      double last = -1;
      for (Object beat : beats) {
        double time = number(beat);
        require(time > last && time >= start && time < end);
        last = time;
      }
      require(index == 0 || !beats.isEmpty() && number(beats.get(0)) == start);
      if (base) originals.put(start, bar);
      else {
        Map<String, Object> old = originals.get(start);
        if (old != null && (end == number(old.get("end")) || index == number(old.get("number")))
            && signature.equals(old.get("timeSignature")) && beats.equals(old.get("beats"))) continue;
        int count = Integer.parseInt(signature.split("/")[0]);
        require(count >= 2 && count <= 7 && (index == 0 || i == rows.size() - 1
            ? beats.size() <= count : beats.size() == count));
      }
    }
    require(previous == length);
  }

  private Map<String, Object> hits(Map<String, Object> doc) throws IOException {
    Map<String, Object> instruments = object(doc.get("events"));
    require(instruments.size() == KIT.size());
    for (String part : KIT) {
      List<?> times = array(instruments.get(part));
      require(times.size() <= 50_000);
      for (Object time : times) point(time, length);
    }
    return instruments;
  }

  private static void hands(Map<String, Object> doc, Map<String, Object> instruments) throws IOException {
    List<?> labels = array(doc.getOrDefault("sticking", Collections.emptyList()));
    if (labels.isEmpty()) return;
    Set<String> seen = new HashSet<>();
    Map<String, Map<Double, Integer>> counts = new HashMap<>();
    for (Object value : labels) {
      Map<String, Object> row = object(value);
      String part = text(row.get("instrument"));
      double at = number(row.get("time")), occurrence = number(row.get("occurrence"));
      require(KIT.contains(part) && !part.equals("kick") && text(row.get("hand")).matches("[LR]"));
      if (!counts.containsKey(part)) {
        Map<Double, Integer> count = new HashMap<>();
        for (Object time : array(instruments.get(part))) count.merge(number(time), 1, Integer::sum);
        counts.put(part, count);
      }
      require(occurrence >= 0 && (int) occurrence == occurrence
          && occurrence < counts.get(part).getOrDefault(at, 0) && seen.add(part + ":" + at + ":" + occurrence));
    }
  }

  private void labels(Map<String, Object> doc, String field, boolean markers) throws IOException {
    List<?> labels = array(doc.getOrDefault(field, Collections.emptyList()));
    require(labels.size() <= (markers ? 1000 : 2000));
    Set<String> seen = new HashSet<>();
    for (Object value : labels) {
      Map<String, Object> row = object(value);
      String id = text(row.get("id")), label = text(row.get("text"));
      require(id.matches("[a-zA-Z0-9_-]{1,64}") && seen.add(id)
          && label.length() <= (markers ? 120 : 240)
          && !label.matches("(?s).*[\\x00-\\x1f\\x7f\ufffe\uffff].*"));
      if (markers) point(row.get("time"), length);
      else {
        require(text(row.get("kind")).matches("lyric|note") && !label.trim().isEmpty());
        range(row, length, true);
      }
    }
  }

  private static void point(Object value, double duration) throws IOException {
    double time = number(value);
    require(time >= 0 && time < duration);
  }

  private static void range(Map<String, Object> row, double duration, boolean open) throws IOException {
    point(row.get("start"), duration);
    require(row.containsKey("end"));
    if (!open || row.get("end") != null) {
      double end = number(row.get("end"));
      require(end > number(row.get("start")) && end <= duration);
    }
    if (row.containsKey("cuts")) require(row.get("end") != null && text(row.get("cuts")).matches("both|start|end"));
  }

  static void validatePractice(Map<String, Object> info, double duration) throws IOException {
    require(info.get("stems") == null || text(info.get("stems")).matches("up|split"));
    if (info.get("practice") == null) return;
    Map<String, Object> practice = object(info.get("practice"));
    require(PARTS.contains(text(practice.get("track"))));
    String speed = text(practice.get("speed"));
    require(speed.matches("0\\.[5-9][0-9]?|1(?:\\.[0-2][0-9]?)?") && Double.parseDouble(speed) <= 1.25);
    double time = number(practice.get("time"));
    require(time >= 0 && time <= duration);
    range(object(practice.get("range")), duration, false);
    List<?> bookmarks = array(practice.getOrDefault("bookmarks", Collections.emptyList()));
    require(bookmarks.size() <= 100);
    for (Object value : bookmarks) {
      Map<String, Object> bookmark = object(value);
      require(Brp.title(bookmark.get("name")).length() <= 60);
      range(bookmark, duration, true);
    }
  }

  Map<String, Object> project(String id, Map<String, Object> info) throws IOException {
    Map<String, Object> data = new LinkedHashMap<>(), tracks = new LinkedHashMap<>(), caps = new LinkedHashMap<>();
    for (int i = 0; i < PARTS.size(); i++) tracks.put(PARTS.get(i), "/audio/" + Brp.TRACKS[i] + "?song=" + id);
    for (String key : Arrays.asList("edit", "backup", "exportMidi", "exportMusicXml", "exportPdf", "reference")) {
      caps.put(key, false);
    }
    data.put("projectId", id);
    data.put("sourceHint", info.get("song"));
    List<?> files = array(info.get("files"));
    data.put("inputSha256", object(files.get(files.size() - 3)).get("sha"));
    long bytes = 0;
    for (Object track : files.subList(files.size() - 3, files.size())) bytes += (long) number(object(track).get("size"));
    data.put("mediaBytes", bytes);
    data.put("title", info.get("title"));
    data.put("demo", Boolean.TRUE.equals(info.get("demo")));
    data.put("durationSeconds", length);
    data.put("estimatedBpm", info.get("bpm"));
    data.put("timeline", timeline);
    data.put("events", events);
    data.put("edits", edits);
    data.put("tracks", tracks);
    data.put("capabilities", caps);
    data.put("stickingSchemaVersion", 1);
    data.put("annotationSchemaVersion", 1);
    data.put("practice", info.get("practice"));
    data.put("stems", info.get("stems"));
    return data;
  }
}
