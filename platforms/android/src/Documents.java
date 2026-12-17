package app.beatroom.practice.internal;

import android.util.JsonReader;
import android.util.JsonToken;
import android.util.JsonWriter;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

import static app.beatroom.practice.internal.Brp.require;

/** Strict UTF-8 and JSON, bounded before descending. Duplicate keys are ambiguous. */
final class Documents {
  private int remaining = 500_000;

  static Map<String, Object> read(byte[] bytes) throws IOException {
    try (JsonReader in = new JsonReader(new InputStreamReader(
        new ByteArrayInputStream(bytes), StandardCharsets.UTF_8.newDecoder()))) {
      Map<String, Object> value = object(new Documents().next(in, 0));
      require(in.peek() == JsonToken.END_DOCUMENT);
      return value;
    }
  }

  private Object next(JsonReader in, int depth) throws IOException {
    require(depth <= 13 && --remaining >= 0);
    switch (in.peek()) {
      case BEGIN_OBJECT:
        Map<String, Object> values = new LinkedHashMap<>();
        in.beginObject();
        while (in.hasNext()) {
          String key = in.nextName();
          require(!values.containsKey(key));
          values.put(key, next(in, depth + 1));
        }
        in.endObject();
        return values;
      case BEGIN_ARRAY:
        List<Object> list = new ArrayList<>();
        in.beginArray();
        while (in.hasNext()) list.add(next(in, depth + 1));
        in.endArray();
        return list;
      case STRING: return in.nextString();
      case NUMBER: return in.nextDouble();
      case BOOLEAN: return in.nextBoolean();
      case NULL: in.nextNull(); return null;
      default: throw new IOException("无效的谱面数据");
    }
  }

  static void save(File file, Map<String, Object> value) throws IOException {
    try (JsonWriter out = new JsonWriter(new BufferedWriter(
        new OutputStreamWriter(new FileOutputStream(file), StandardCharsets.UTF_8)))) {
      write(out, value);
    }
  }

  private static void write(JsonWriter out, Object value) throws IOException {
    if (value == null) out.nullValue();
    else if (value instanceof Boolean) out.value((boolean) value);
    else if (value instanceof Number) out.value((Number) value);
    else if (value instanceof String) out.value((String) value);
    else if (value instanceof List) {
      out.beginArray();
      for (Object element : (List<?>) value) write(out, element);
      out.endArray();
    } else {
      out.beginObject();
      for (Map.Entry<String, Object> field : object(value).entrySet()) {
        out.name(field.getKey());
        write(out, field.getValue());
      }
      out.endObject();
    }
  }

  @SuppressWarnings("unchecked")
  static Map<String, Object> object(Object value) throws IOException {
    require(value instanceof Map);
    return (Map<String, Object>) value;
  }

  static List<?> array(Object value) throws IOException {
    require(value instanceof List);
    return (List<?>) value;
  }

  static String text(Object value) throws IOException {
    require(value instanceof String);
    return (String) value;
  }

  static double number(Object value) throws IOException {
    require(value instanceof Double && Double.isFinite((Double) value));
    return (Double) value;
  }

  static long positive(Object value, long max) throws IOException {
    double n = number(value);
    require(n > 0 && n <= max && (long) n == n);
    return (long) n;
  }
}
