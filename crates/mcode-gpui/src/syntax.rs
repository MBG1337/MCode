use crate::theme::MCodeTheme;
use gpui::{HighlightStyle, Hsla};
use std::ops::Range;

pub fn detect_language(file_name: &str) -> &'static str {
    let lower = file_name.to_ascii_lowercase();
    if lower.ends_with(".tsx") { return "TypeScript JSX"; }
    if lower.ends_with(".ts") || lower.ends_with(".mts") || lower.ends_with(".cts") { return "TypeScript"; }
    if lower.ends_with(".jsx") { return "JavaScript JSX"; }
    if lower.ends_with(".js") || lower.ends_with(".mjs") || lower.ends_with(".cjs") { return "JavaScript"; }
    if lower.ends_with(".rs") { return "Rust"; }
    if lower.ends_with(".py") || lower.ends_with(".pyw") { return "Python"; }
    if lower.ends_with(".go") { return "Go"; }
    if lower.ends_with(".cpp") || lower.ends_with(".cc") || lower.ends_with(".hpp") || lower.ends_with(".c") || lower.ends_with(".h") { return "C / C++"; }
    if lower.ends_with(".java") { return "Java"; }
    if lower.ends_with(".astro") { return "Astro"; }
    if lower.ends_with(".html") || lower.ends_with(".htm") { return "HTML"; }
    if lower.ends_with(".css") || lower.ends_with(".scss") || lower.ends_with(".sass") { return "CSS"; }
    if lower.ends_with(".json") || lower.ends_with(".jsonc") { return "JSON"; }
    if lower.ends_with(".toml") { return "TOML"; }
    if lower.ends_with(".yml") || lower.ends_with(".yaml") { return "YAML"; }
    if lower.ends_with(".xml") || lower.ends_with(".svg") { return "XML"; }
    if lower.ends_with(".sql") { return "SQL"; }
    if lower.ends_with(".md") || lower.ends_with(".mdx") { return "Markdown"; }
    if lower.ends_with(".sh") || lower.ends_with(".ps1") { return "Shell"; }
    "Plain Text"
}

fn is_keyword(lang: &str, word: &str) -> bool {
    match lang {
        "Rust" => matches!(word,
            "fn" | "let" | "mut" | "const" | "pub" | "struct" | "enum" | "impl" | "trait" | "use" | "mod" |
            "if" | "else" | "match" | "for" | "while" | "loop" | "return" | "break" | "continue" | "async" |
            "await" | "move" | "where" | "type" | "as" | "in" | "ref" | "self" | "Self" | "super" | "crate" |
            "true" | "false" | "unsafe" | "extern" | "dyn" | "static"
        ),
        "Python" => matches!(word,
            "def" | "class" | "import" | "from" | "as" | "if" | "elif" | "else" | "for" | "while" | "return" |
            "try" | "except" | "finally" | "with" | "lambda" | "yield" | "async" | "await" | "pass" | "break" |
            "continue" | "and" | "or" | "not" | "in" | "is" | "True" | "False" | "None"
        ),
        "Go" => matches!(word,
            "func" | "package" | "import" | "type" | "struct" | "interface" | "var" | "const" | "if" | "else" |
            "for" | "range" | "switch" | "case" | "default" | "return" | "go" | "defer" | "chan" | "select" |
            "map" | "true" | "false" | "nil"
        ),
        "JSON" | "TOML" | "YAML" => matches!(word, "true" | "false" | "null" | "None"),
        "SQL" => matches!(word.to_ascii_uppercase().as_str(),
            "SELECT" | "FROM" | "WHERE" | "INSERT" | "INTO" | "VALUES" | "UPDATE" | "SET" | "DELETE" |
            "JOIN" | "LEFT" | "RIGHT" | "INNER" | "ON" | "GROUP" | "BY" | "ORDER" | "LIMIT" | "CREATE" |
            "TABLE" | "AND" | "OR" | "NOT" | "NULL" | "AS"
        ),
        _ => matches!(word,
            "function" | "const" | "let" | "var" | "return" | "if" | "else" | "for" | "while" | "do" |
            "switch" | "case" | "default" | "break" | "continue" | "import" | "export" | "from" | "as" |
            "async" | "await" | "try" | "catch" | "finally" | "throw" | "new" | "class" | "extends" |
            "interface" | "type" | "enum" | "implements" | "public" | "private" | "protected" | "readonly" |
            "static" | "void" | "null" | "undefined" | "true" | "false" | "this" | "super" | "typeof" | "in" | "of"
        ),
    }
}

fn is_builtin_type(word: &str) -> bool {
    matches!(word,
        "string" | "number" | "boolean" | "any" | "unknown" | "never" | "object" | "Promise" | "Array" |
        "Record" | "Map" | "Set" | "Option" | "Result" | "Vec" | "String" | "str" | "bool" | "usize" |
        "isize" | "i8" | "i16" | "i32" | "i64" | "u8" | "u16" | "u32" | "u64" | "f32" | "f64" | "char" | "int" | "float"
    )
}

fn style(color: Hsla) -> HighlightStyle {
    HighlightStyle {
        color: Some(color),
        ..Default::default()
    }
}

/// Highlights a single line (or short slice) into GPUI `StyledText` highlight ranges.
/// For Astro files, `in_frontmatter` enables TypeScript highlighting inside `--- ... ---`.
pub fn highlight_line(
    text: &str,
    lang: &str,
    in_frontmatter: bool,
    theme: &MCodeTheme,
    find_query: Option<&str>,
) -> Vec<(Range<usize>, HighlightStyle)> {
    let mut out = Vec::new();
    let bytes = text.as_bytes();
    let len = bytes.len();
    let mut i = 0;

    let eff_lang = if lang == "Astro" && in_frontmatter { "TypeScript" } else { lang };
    let hash_comment = matches!(eff_lang, "Python" | "TOML" | "YAML" | "Shell");
    let xml_like = matches!(lang, "HTML" | "XML" | "Astro") && !in_frontmatter;

    while i < len {
        let ch = bytes[i];
        if lang == "Astro" && text[i..].starts_with("---") {
            out.push((i..i + 3, style(theme.syntax.operator)));
            i += 3;
            continue;
        }
        if (ch == b'/' && i + 1 < len && bytes[i + 1] == b'/')
            || (hash_comment && ch == b'#')
            || (eff_lang == "SQL" && ch == b'-' && i + 1 < len && bytes[i + 1] == b'-')
        {
            out.push((i..len, style(theme.syntax.comment)));
            break;
        }
        if xml_like && text[i..].starts_with("<!--") {
            let end = text[i + 4..].find("-->").map_or(len, |e| i + 4 + e + 3);
            out.push((i..end, style(theme.syntax.comment)));
            i = end;
            continue;
        }
        if ch == b'"' || ch == b'\'' || ch == b'`' {
            let quote = ch;
            let start = i;
            i += 1;
            while i < len {
                if bytes[i] == b'\\' && i + 1 < len {
                    i += 2;
                    continue;
                }
                if bytes[i] == quote {
                    i += 1;
                    break;
                }
                i += 1;
            }
            out.push((start..i, style(theme.syntax.string)));
            continue;
        }
        if lang == "Markdown" && i == 0 && ch == b'#' {
            out.push((0..len, style(theme.syntax.tag)));
            break;
        }
        if xml_like && ch == b'<' {
            let start = i;
            i += 1;
            if i < len && bytes[i] == b'/' {
                i += 1;
            }
            let name_start = i;
            while i < len && (bytes[i].is_ascii_alphanumeric() || matches!(bytes[i], b'-' | b'_' | b':')) {
                i += 1;
            }
            if i > name_start {
                out.push((start..name_start, style(theme.syntax.operator)));
                out.push((name_start..i, style(theme.syntax.tag)));
                continue;
            }
            out.push((start..i, style(theme.syntax.operator)));
            continue;
        }
        if ch.is_ascii_digit() {
            let start = i;
            while i < len && (bytes[i].is_ascii_alphanumeric() || matches!(bytes[i], b'.' | b'_')) {
                i += 1;
            }
            out.push((start..i, style(theme.syntax.number)));
            continue;
        }
        if ch.is_ascii_alphabetic() || ch == b'_' || ch == b'$' {
            let start = i;
            while i < len && (bytes[i].is_ascii_alphanumeric() || matches!(bytes[i], b'_' | b'$')) {
                i += 1;
            }
            let word = &text[start..i];
            let next_non_ws = text[i..].bytes().find(|b| !matches!(b, b' ' | b'\t'));
            let color = if is_keyword(eff_lang, word) {
                Some(theme.syntax.keyword)
            } else if is_builtin_type(word) || (word.starts_with(|c: char| c.is_ascii_uppercase()) && word.len() > 1) {
                Some(theme.syntax.ty)
            } else if next_non_ws == Some(b'(') {
                Some(theme.syntax.func)
            } else if next_non_ws == Some(b':') && matches!(eff_lang, "JSON" | "YAML" | "TOML" | "CSS") {
                Some(theme.syntax.property)
            } else {
                None
            };
            if let Some(col) = color {
                out.push((start..i, style(col)));
            }
            continue;
        }
        if matches!(ch, b'=' | b'+' | b'-' | b'*' | b'/' | b'%' | b'!' | b'<' | b'>' | b'&' | b'|' | b'^' | b':' | b';' | b',' | b'.' | b'?') {
            out.push((i..i + 1, style(theme.syntax.operator)));
            i += 1;
            continue;
        }
        let step = text[i..].chars().next().map_or(1, char::len_utf8);
        i += step;
    }

    // Subtle accent background for ASCII case-insensitive find matches
    if let Some(q) = find_query.filter(|s| !s.is_empty() && s.is_ascii() && text.is_ascii()) {
        let low = text.to_ascii_lowercase();
        let needle = q.to_ascii_lowercase();
        let mut s = 0;
        while let Some(pos) = low[s..].find(&needle) {
            let abs = s + pos;
            let end = abs + needle.len();
            out.push((
                abs..end,
                HighlightStyle {
                    background_color: Some(theme.accent_soft),
                    ..Default::default()
                },
            ));
            s = end;
        }
        out.sort_by_key(|(r, _)| (r.start, r.end));
    }

    out
}
