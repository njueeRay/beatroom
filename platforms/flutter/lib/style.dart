import 'package:flutter/material.dart';

const paper = Color(0xfffbf8f1);
const ink = Color(0xff20242a);
const accent = Color(0xffec500e);
const muted = Color(0xff666b70);
const line = Color(0xffdedbd3);
const pale = Color(0xffffe5d3);
const heavy = FontWeight.w800;
const gap = SizedBox(width: 12);
const rule = Divider(height: 1, thickness: 1, color: line);
const digits = [FontFeature.tabularFigures()];

ThemeData get roomTheme {
  final scheme = ColorScheme.fromSeed(
    seedColor: accent,
    primary: accent,
    onPrimary: Colors.white,
    surface: paper,
    onSurface: ink,
    outlineVariant: line,
    secondary: ink,
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    fontFamily: 'Microsoft YaHei UI',
    scaffoldBackgroundColor: paper,
    dividerColor: line,
    tooltipTheme: const TooltipThemeData(
      waitDuration: Duration(milliseconds: 420),
    ),
    inputDecorationTheme: const InputDecorationTheme(
      border: OutlineInputBorder(
        borderRadius: BorderRadius.all(Radius.circular(10)),
      ),
      isDense: true,
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 17),
        textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: ink,
        textStyle: const TextStyle(fontWeight: FontWeight.w600),
      ),
    ),
    splashFactory: NoSplash.splashFactory,
  );
}

Widget label(
  String value, {
  double size = 14,
  Color color = ink,
  FontWeight weight = FontWeight.w500,
}) => Text(
  value,
  maxLines: 1,
  overflow: TextOverflow.ellipsis,
  style: TextStyle(
    fontSize: size,
    fontWeight: weight,
    color: color,
    fontFeatures: digits,
  ),
);

Widget brand({double size = 31}) => Row(
  mainAxisSize: MainAxisSize.min,
  children: [
    Image.asset('assets/mark.png', width: size, height: size),
    const SizedBox(width: 7),
    Text(
      'Beatroom',
      style: TextStyle(
        fontSize: size * .81,
        color: ink,
        fontFamily: 'Segoe UI',
        fontWeight: FontWeight.w900,
        letterSpacing: -1.1,
      ),
    ),
  ],
);

Widget action(
  IconData icon,
  String text,
  VoidCallback? tap, {
  bool active = false,
}) => TextButton.icon(
  style: TextButton.styleFrom(
    backgroundColor: active ? pale : null,
    foregroundColor: active ? const Color(0xffad3201) : ink,
    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 14),
  ),
  onPressed: tap,
  icon: Icon(icon, size: 19),
  label: Text(text),
);

void tell(BuildContext context, String text) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(
      SnackBar(
        behavior: SnackBarBehavior.floating,
        margin: EdgeInsets.fromLTRB(
          24,
          8,
          (MediaQuery.sizeOf(context).width - 550).clamp(24.0, double.infinity),
          144,
        ),
        backgroundColor: ink,
        content: Text(text),
        showCloseIcon: true,
      ),
    );
}

Future<bool> confirm(
  BuildContext context,
  String title,
  String detail,
  String ok,
) async =>
    await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(title),
        content: SizedBox(
          width: 400,
          child: Text(detail, style: const TextStyle(height: 1.75)),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(c, true),
            child: Text(ok),
          ),
        ],
      ),
    ) ??
    false;

Future<String?> ask(
  BuildContext context,
  String title,
  String initial, {
  int limit = 50,
}) async {
  String value = initial;
  return showDialog<String>(
    context: context,
    builder: (c) => AlertDialog(
      title: Text(title),
      content: SizedBox(
        width: 340,
        child: TextFormField(
          initialValue: initial,
          maxLength: limit,
          autofocus: true,
          selectAllOnFocus: true,
          onChanged: (v) => value = v,
          onFieldSubmitted: (v) => Navigator.pop(c, v.trim()),
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(c), child: const Text('取消')),
        FilledButton(
          onPressed: () => Navigator.pop(c, value.trim()),
          child: const Text('确定'),
        ),
      ],
    ),
  );
}
