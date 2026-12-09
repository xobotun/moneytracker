# Splits a shell command (all of stdin) into command segments, one per output line.
# A segment ends at an unquoted `&&`, `||`, `;`, `|`, `&`, `(`, `)`, `{`, `}`, backtick or newline.
# Quoted text ('...' and "...") stays inside its segment, a newline inside quotes becomes a space,
# a backslash escapes the next character outside single quotes, and the body of a heredoc
# (<<WORD, <<-WORD, <<'WORD', <<"WORD") up to its terminator line is dropped when the command it
# feeds is on the safe list (cat, grep, git ...: it only reads the text), so a word that is only
# mentioned in an argument or such a body never starts a segment. The body of any other command
# (bash, sh, ssh, python, node ...: it may run the text) is kept and split into segments.
# `$(...)` and backtick spans inside double quotes are segments of their own. Not parsed:
# `bash -c '...'`, here-strings, `cat <<EOF | bash`.
function flush() { print seg; seg = "" }
function safe_heredoc(cmd,   t, w) {
  t = cmd
  sub(/^[ \t]+/, "", t)
  while (match(t, /^([A-Za-z_][A-Za-z0-9_]*=[^ \t]*|env|command|sudo|time|nohup)[ \t]+/)) t = substr(t, RLENGTH + 1)
  w = t; sub(/[ \t].*$/, "", w); sub(/^.*\//, "", w)
  return (w in SAFE)
}
function endsub() { flush(); sp--; q = "\""; seg = "\""; i++ }
BEGIN {
  RS = "\001"; ORS = "\n"
  n_safe = split("cat tee grep egrep fgrep rg sed awk wc sort head tail less more git tr cut diff patch", sl, " ")
  for (k = 1; k <= n_safe; k++) SAFE[sl[k]] = 1
}
{
  s = $0; n = length(s); seg = ""; q = ""; npend = 0; sp = 0; term = ""
  i = 1
  while (i <= n) {
    c = substr(s, i, 1)
    if (q == "'") {
      if (c == "'") q = ""
      seg = seg (c == "\n" ? " " : c); i++; continue
    }
    if (c == "\\") { seg = seg c substr(s, i + 1, 1); i += 2; continue }
    if (q == "\"") {
      if (c == "$" && substr(s, i + 1, 1) == "(") { flush(); sp++; stk[sp] = ")"; sd[sp] = 0; q = ""; i += 2; continue }
      if (c == "`") { flush(); sp++; stk[sp] = "`"; sd[sp] = 0; q = ""; i++; continue }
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
      if (w != "") { npend++; pw[npend] = w; ps[npend] = strip; pk[npend] = !safe_heredoc(seg) }
      seg = seg substr(s, i, j - i); i = j; continue
    }
    if (c == "\n") {
      flush(); i++
      while (1) {
        if (term != "") {             # a kept heredoc body: its terminator line ends it
          e = index(substr(s, i), "\n")
          line = (e == 0) ? substr(s, i) : substr(s, i, e - 1)
          if (tstrip) sub(/^\t+/, "", line)
          if (line != term) break
          i += (e == 0) ? length(line) + 1 : e
          term = ""
        }
        if (npend == 0) break
        if (pk[1]) { term = pw[1]; tstrip = ps[1] }
        else {                        # drop the body of a heredoc that only reads text
          while (i <= n) {
            e = index(substr(s, i), "\n")
            line = (e == 0) ? substr(s, i) : substr(s, i, e - 1)
            i += (e == 0) ? length(line) + 1 : e
            if (ps[1]) sub(/^\t+/, "", line)
            if (line == pw[1]) break
          }
        }
        for (m = 1; m < npend; m++) { pw[m] = pw[m + 1]; ps[m] = ps[m + 1]; pk[m] = pk[m + 1] }
        npend--
      }
      continue
    }
    if (c == "&" || c == "|") {
      flush(); i += (substr(s, i + 1, 1) == c) ? 2 : 1; continue
    }
    if (sp > 0 && c == "`" && stk[sp] == "`") { endsub(); continue }
    if (sp > 0 && stk[sp] == ")") {
      if (c == "(") sd[sp]++
      else if (c == ")") { if (sd[sp] == 0) { endsub(); continue } sd[sp]-- }
    }
    if (c == ";" || c == "(" || c == ")" || c == "{" || c == "}" || c == "`") { flush(); i++; continue }
    seg = seg c; i++
  }
  flush()
}
