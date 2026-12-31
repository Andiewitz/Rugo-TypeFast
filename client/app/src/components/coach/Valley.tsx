export function Valley() {
  return <svg viewBox="0 0 600 250" preserveAspectRatio="none" className="crew-valley" aria-hidden="true">
    <g fill="#fff">
      <path d="M-9 56Q-4 30 16 34C21 4 61 10 61 34Q82 31 86 56Z"/>
      <path opacity=".8" d="M510 38Q513 21 529 23C537-3 573 7 572 25Q592 20 596 38Z"/>
      <path d="M215 78Q215 61 232 63Q245 35 263 63Q279 61 282 78Z"/>
    </g>
    <path fill="var(--ridge)" d="M0 95Q42 105 87 156T196 165Q233 141 288 181T461 193Q534 161 600 167V250H0Z"/>
    <path fill="var(--hill)" d="M0 135Q55 183 145 196Q269 211 398 205T600 186V250H0Z"/>
    <path fill="var(--field)" d="M0 203Q179 191 320 218T600 212V250H0Z"/>
    <g fill="var(--leaf)">
      <path d="M0 145Q20 129 28 166Q48 149 46 188Q76 175 67 205Q98 194 103 250H0Z"/>
      <path d="M600 128Q577 110 573 169Q549 153 553 194Q512 170 520 213Q498 197 470 250H600Z"/>
      <ellipse cx="150" cy="225" rx="90" ry="10" opacity=".58"/>
    </g>
    <path d="M17 209l-5-10m13 6 4-14m26 40-7-10m494 4-4-13m12 11 5-10m35-12-2-11m-9 9-5-5"
      stroke="#fff" strokeWidth="5" strokeLinecap="round" opacity=".55"/>
    <g fill="#fff" className="crew-glint">
      <path d="M40 88Q42 103 54 105Q41 107 40 121Q38 107 26 105Q38 103 40 88M254 129Q255 139 265 141Q256 142 254 154Q253 142 244 141Q253 139 254 129"/>
      <circle cx="231" cy="33" r="5"/><circle cx="75" cy="161" r="4"/>
    </g>
  </svg>
}
