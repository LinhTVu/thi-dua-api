import { NextRequest, NextResponse } from "next/server";

/** Basic auth */
const API_KEY = process.env.API_KEY || "change-me";

/** Helpers */
const norm = (s: string) =>
  (s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

const splitClauses = (t: string) =>
  String(t)
    .replace(/\s+OR\s+/gi, ";")
    .split(/[\n;.]+/)
    .map((s) => s.trim())
    .filter(Boolean);

/** GET → health check */
export async function GET() {
  return NextResponse.json({ ok: true, message: "parse endpoint alive" });
}

/** POST → real parser */
export async function POST(req: NextRequest) {
  try {
    const apiKey = req.headers.get("x-api-key");
    if (!apiKey || apiKey !== API_KEY) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const { text, students = [], criteria = [] } = await req.json();
    if (!text) {
      return NextResponse.json({ ok: false, error: "Missing text" }, { status: 400 });
    }

    // Prepare lookup tables
    const R = (students as any[])
      .map((s) => ({
        student_id: String(s.student_id || ""),
        name: String(s.name || ""),
        norm: norm(String(s.name || "")),
      }))
      .filter((s) => s.name);

    const C = (criteria as any[])
      .map((c) => {
        const keyword = String(c.keyword || "");
        const synonyms = String(c.synonyms || "");
        const default_point = Number(c.default_point || 0);
        const keys = [keyword].concat(
          synonyms.split(/[,|]/).map((x: string) => x.trim()).filter(Boolean)
        );
        return { keyword, default_point, norms: keys.map(norm) };
      })
      .filter((c) => c.keyword);

    // Find best-matching criterion
    const findCriteria = (clause: string) => {
      const n = norm(clause);
      let best: any = null,
        len = 0;
      for (const c of C)
        for (const k of c.norms)
          if (k && n.includes(k) && k.length > len) {
            best = c;
            len = k.length;
          }
      return best ? { keyword: best.keyword, point: best.default_point } : null;
    };

    // Find matching students
    const findStudents = (clause: string) => {
      const n = norm(clause);
      const res = new Map<string, any>();
      const colon = clause.indexOf(":");
      if (colon !== -1) {
        const rhs = clause.slice(colon + 1);
        const parts = rhs.split(/,|and|và/gi).map((s) => s.trim()).filter(Boolean);
        for (const raw of parts) {
          const np = norm(raw);
          for (const s of R)
            if (np === s.norm || np.includes(s.norm) || n.includes(s.norm))
              res.set(s.student_id, s);
        }
      }
      for (const s of R)
        if (s.norm.length >= 4 && n.includes(s.norm)) res.set(s.student_id, s);
      return Array.from(res.values());
    };

    const pairs: any[] = [];
    let hasException = false;

    for (const clause of splitClauses(text)) {
      const crit = findCriteria(clause);
      const studs = findStudents(clause);
      if (crit && studs.length) {
        for (const s of studs)
          pairs.push({
            clause,
            student_id: s.student_id,
            student_name: s.name,
            criteria_keyword: crit.keyword,
            point: crit.point,
            exception: false,
          });
      } else {
        hasException = true;
        pairs.push({
          clause,
          student_id: studs[0]?.student_id || "",
          student_name: studs[0]?.name || "",
          criteria_keyword: crit?.keyword || "",
          point: crit?.point || 0,
          exception: true,
        });
      }
    }

    return NextResponse.json({ ok: true, pairs, hasException });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
