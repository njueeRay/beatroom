import 'package:flutter/material.dart';

const paper = Color(0xfffcf8ee);
const ink = Color(0xff20232c);
const accent = Color(0xffed510d);
const muted = Color(0xff635c54);
const line = Color(0xffd6cfc1);
const pale = Color(0xffffe3cc);
const rust = Color(0xffb53708);
const heavy = FontWeight.w800;
const gap = SizedBox(width: 12);
const rule = Divider(height: 1, thickness: 1, color: line);
const digits = [FontFeature.tabularFigures()];

const _buttonLabel = TextStyle(
  fontFamily: 'Segoe UI',
  fontFamilyFallback: ['Microsoft YaHei UI', 'Microsoft YaHei'],
  fontWeight: FontWeight.w600,
);

ThemeData get roomTheme {
  final scheme = ColorScheme.fromSeed(
    seedColor: accent,
    primary: rust,
    onPrimary: Colors.white,
    surface: paper,
    onSurface: ink,
    outlineVariant: line,
    secondary: ink,
  );
  return ThemeData(
    useMaterial3: true,
    dialogTheme: const DialogThemeData(
      backgroundColor: paper,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.all(Radius.circular(14)),
      ),
    ),
    popupMenuTheme: const PopupMenuThemeData(
      color: paper,
      surfaceTintColor: Colors.transparent,
    ),
    colorScheme: scheme,
    fontFamily: 'Segoe UI',
    fontFamilyFallback: const ['Microsoft YaHei UI', 'Microsoft YaHei'],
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
        textStyle: _buttonLabel.copyWith(
          fontSize: 15,
          fontWeight: FontWeight.w700,
        ),
        shape: const StadiumBorder(),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: ink,
        textStyle: _buttonLabel,
      ),
    ),
    focusColor: const Color(0x33b53708),
    hoverColor: const Color(0xfff2ebdd),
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
    const SizedBox(width: 8),
    Text(
      'Beatroom',
      style: TextStyle(
        fontSize: size / 1.3,
        color: ink,
        fontFamily: 'Segoe UI',
        fontWeight: FontWeight.w700,
        letterSpacing: -size * .04,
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
        scrollable: true,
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

/// Common desktop header shared by the collection and drill pages.
class RoomNav extends StatelessWidget {
  const RoomNav({
    super.key,
    required this.active,
    required this.song,
    required this.drills,
    required this.library,
    required this.upload,
    this.hasSong = false,
  });
  final String active;
  final VoidCallback song, drills, library, upload;
  final bool hasSong;

  @override
  Widget build(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    final w = size.width;
    final narrow = w < 750;
    final brandSize = (w * .0255).clamp(24.0, 39.0);
    final spacing = SizedBox(width: (w * .0275).clamp(10.0, 42.0));
    Widget link(String key, String text, VoidCallback onTap) {
      final selected = key == active;
      return Semantics(
        selected: selected,
        child: InkWell(
          onTap: onTap,
          hoverColor: const Color(0xfff2ebdd),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 3),
            alignment: Alignment.center,
            decoration: BoxDecoration(
              border: Border(
                bottom: BorderSide(
                  width: 5,
                  color: selected ? accent : Colors.transparent,
                ),
              ),
            ),
            child: Padding(
              padding: const EdgeInsets.only(top: 5),
              child: label(
                text,
                size: (w * .0124).clamp(15.0, 19.0),
                weight: FontWeight.w700,
                color: selected ? rust : ink,
              ),
            ),
          ),
        ),
      );
    }

    return Center(
      child: Container(
        height: (size.height * .08).clamp(64.0, 86.0),
        width: (w * .94).clamp(0.0, 1440.0),
        decoration: const BoxDecoration(
          border: Border(bottom: BorderSide(color: ink, width: 1.5)),
        ),
        child: Row(
          children: [
            InkWell(
              onTap: library,
              child: narrow
                  ? Image.asset(
                      'assets/mark.png',
                      width: 34,
                      semanticLabel: 'Beatroom 曲库',
                    )
                  : brand(size: brandSize * 1.3),
            ),
            SizedBox(width: (w * .03).clamp(10.0, 46.0)),
            link('song', hasSong ? '回到原曲' : '示范曲', song),
            spacing,
            link('drills', '基本功', drills),
            spacing,
            link('library', '我的曲库', library),
            const Spacer(),
            if (narrow)
              IconButton(
                onPressed: upload,
                tooltip: '导入歌曲',
                icon: const Icon(Icons.add),
              )
            else
              FilledButton.icon(
                style:
                    FilledButton.styleFrom(
                      backgroundColor: ink,
                      minimumSize: const Size(44, 44),
                      visualDensity: VisualDensity.standard,
                      padding: const EdgeInsets.symmetric(horizontal: 18),
                    ).copyWith(
                      backgroundColor: WidgetStateProperty.resolveWith(
                        (s) => s.contains(WidgetState.hovered) ? rust : ink,
                      ),
                    ),
                onPressed: upload,
                icon: const Icon(Icons.add, size: 18),
                label: Text(
                  '导入歌曲',
                  style: TextStyle(
                    fontSize: (w * .011).clamp(14.0, 17.0),
                    fontWeight: heavy,
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class DrumArt extends StatelessWidget {
  const DrumArt({super.key});

  @override
  Widget build(BuildContext context) => Image.asset(
    'assets/snare.png',
    fit: BoxFit.contain,
    filterQuality: FilterQuality.high,
    excludeFromSemantics: true,
  );
}

enum ScoreViewLabel {
  staff('五线谱', 'Staff'),
  grid('节奏格', 'Grid'),
  backToStaff('切回五线谱', 'Back to staff');

  const ScoreViewLabel(this.zh, this.en);
  final String zh;
  final String en;
  // Flutter defaults to English when no app locale is set. Keep Beatroom's
  // Chinese default until the host explicitly opts in to another catalog.
  String get label => forLanguage(
    const String.fromEnvironment('BEATROOM_SCORE_LANGUAGE', defaultValue: 'zh'),
  );
  String forLanguage(String language) => language == 'en' ? en : zh;
}
