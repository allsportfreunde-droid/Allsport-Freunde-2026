// TODO: Google-Forms-Link eintragen
const FORM_LINK = "https://forms.gle/HIER_LINK_EINTRAGEN";

const betreff = "Wie gefällt es dir bei uns? Dein Feedback 🤍";

const text = `Assalamu Alaikum! 🤍

Wir hoffen, du hattest bei unseren Veranstaltungen eine schöne Zeit!
Uns ist wichtig, dass sich alle bei uns wohlfühlen – deshalb möchten wir
wissen, was dir gefällt und was wir noch besser machen können.

Ob Lob, Kritik oder Ideen – jede Rückmeldung hilft uns weiter.
Das Feedback dauert nur wenige Minuten:
👉 ${FORM_LINK}

Jazakallahu Khairan! 🤍
Dein Team von Allsport Freunde`;

const html = `
<!DOCTYPE html>
<html lang="de">
<head><meta charset="UTF-8"></head>
<body style="background:#f6f9fc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;margin:0;padding:20px 0">
  <div style="background:#fff;margin:0 auto;padding:40px 28px;max-width:520px;border-radius:8px">

    <p style="font-size:22px;font-weight:bold;color:#1a1a1a;margin:0 0 16px">
      Wie gefällt es dir bei uns? 🤍
    </p>

    <p style="font-size:15px;line-height:26px;color:#333;margin:0 0 12px">
      Assalamu Alaikum,
    </p>

    <p style="font-size:15px;line-height:26px;color:#333;margin:0 0 12px">
      wir hoffen, du hattest bei unseren Veranstaltungen eine schöne Zeit!
      Uns ist wichtig, dass sich alle bei uns wohlfühlen – deshalb möchten
      wir wissen, was dir gefällt und was wir noch besser machen können.
    </p>

    <div style="background:#f0f7ff;border-radius:8px;padding:14px 18px;margin:16px 0">
      <p style="font-size:14px;line-height:22px;color:#333;margin:4px 0">
        ⏱️ <strong>Dauer:</strong> nur wenige Minuten
      </p>
      <p style="font-size:14px;line-height:22px;color:#333;margin:4px 0">
        💬 <strong>Worum geht's:</strong> Was lief gut, was können wir besser machen?
      </p>
    </div>

    <p style="font-size:15px;line-height:26px;color:#333;margin:0 0 12px">
      Ob Lob, Kritik oder Ideen – jede Rückmeldung hilft uns, unsere
      Veranstaltungen für die Gemeinschaft weiter zu verbessern.
    </p>

    <a href="${FORM_LINK}"
       style="background:#2563eb;border-radius:6px;color:#fff;display:inline-block;
              font-size:15px;font-weight:bold;padding:12px 28px;
              text-decoration:none;margin:16px 0">
      Feedback geben →
    </a>

    <p style="font-size:15px;line-height:26px;color:#333;margin:12px 0 0">
      Jazakallahu Khairan! 🤍<br>
      Dein Team von Allsport Freunde
    </p>

    <hr style="border:none;border-top:1px solid #e6ebf1;margin:28px 0 16px">

    <p style="font-size:12px;color:#8898aa;line-height:20px;margin:0">
      Allsport Freunde 2026 e.V. – Gemeinsam sportlich in der Rhein-Main-Region
    </p>

  </div>
</body>
</html>
`;

module.exports = { betreff, text, html };
