# Splits a shell command (all of stdin) into command segments, one per output line.
# A segment ends at an unquoted `&&`, `||`, `;`, `|`, `&`, `(`, `)`, `{`, `}`, backtick or newline.
# Quoted text ('...' and "...") stays inside its segment, a newline inside quotes becomes a space,
# a backslash escapes the next character outside single quotes, and the body of a heredoc
# (<<WORD, <<-WORD, <<'WORD', <<"WORD") up to its terminator line is dropped, so a word that is
# only mentioned in an argument or a heredoc body never starts a segment. Not parsed: $(...) or
# backticks inside double quotes, `bash -c '...'`, here-strings.
function flush() { print seg; seg = "" }
BEGIN { RS = "\001"; ORS = "\n" }
{
  s = $0; n = length(s); seg = ""; q = ""; npend = 0
  i = 1
  while (i <= n) {
    c = substr(s, i, 1)
    if (q == "'") {
      if (c == "'") q = ""
      seg = seg (c == "\n" ? " " : c); i++; continue
    }
    if (c == "\\") { seg = seg c substr(s, i + 1, 1); i += 2; continue }
    if (q == "\"") {
      if (c == "\"") q = ""
      seg = seg (c == "\n" ? " " : c); i++; continue
    }
    if (c == "'" || c == "\"") { q = c; seg = seg c; i++; continue }
    if (c == "<" && substr(s, i, 2) == "<<" && substr(s, i, 3) != "<<<") {
      j = i + 2; strip = 0
      if (substr(s, j, 1) == "-") { strip = 1; j++ }
      while (substr(s, j, 1) == " " || substr(s, j, 1) == "\t") j++
      w = ""; wq = ""
      while (j <= n) {
        d = substr(s, j, 1)
        if (wq == "" && (d == "'" || d == "\"")) { wq = d; j++; continue }
        if (wq != "" && d == wq) { wq = ""; j++; continue }
        if (wq == "" && d ~ /[ \t\n;&|()<>]/) break
        w = w d; j++
      }
      if (w != "") { npend++; pw[npend] = w; ps[npend] = strip }
      seg = seg substr(s, i, j - i); i = j; continue
    }
    if (c == "\n") {
      flush(); i++
      while (npend > 0) {          # drop the heredoc bodies opened on the line just ended
        while (i <= n) {
          e = index(substr(s, i), "\n")
          line = (e == 0) ? substr(s, i) : substr(s, i, e - 1)
          i += (e == 0) ? length(line) + 1 : e
          if (ps[1]) sub(/^\t+/, "", line)
          if (line == pw[1]) break
        }
        for (m = 1; m < npend; m++) { pw[m] = pw[m + 1]; ps[m] = ps[m + 1] }
        npend--
      }
      continue
    }
    if (c == "&" || c == "|") {
      flush(); i += (substr(s, i + 1, 1) == c) ? 2 : 1; continue
    }
    if (c == ";" || c == "(" || c == ")" || c == "{" || c == "}" || c == "`") { flush(); i++; continue }
    seg = seg c; i++
  }
  flush()
}
