import Image from "next/image"
import type { ReactNode } from "react"
import { Glasses } from "../home/glasses"

function plate(caption: string, drawing: ReactNode) {
  return (
    <figure className="gc-plate">
      <svg
        viewBox="0 0 560 248"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        {drawing}
      </svg>
      <figcaption>{caption}</figcaption>
    </figure>
  )
}

function label(left: number, top: number, value: string) {
  return (
    <text
      x={left}
      y={top}
      textAnchor="middle"
      fill="currentColor"
      stroke="none"
    >
      {value}
    </text>
  )
}

function board(left: number, top: number, title: string) {
  return (
    <g transform={`translate(${left} ${top})`}>
      <rect width="140" height="74" y="5" rx="8" fill="#191419" />
      <rect width="140" height="74" rx="8" fill="#453438" stroke="#efbb88" />
      <path
        d="M12 9h116M12 65h116"
        strokeDasharray="3 8"
        strokeWidth="6"
        stroke="#efbb88"
      />
      <text x="70" y="43" textAnchor="middle" fill="#fff0dc" stroke="none">
        {title}
      </text>
    </g>
  )
}

function card(left: number, top: number, angle: number) {
  return (
    <g transform={`translate(${left} ${top}) rotate(${angle}) skewX(-9)`}>
      <rect
        x="-46"
        y="-28"
        width="92"
        height="56"
        fill="white"
        stroke="#b88a64"
      />
      {Array.from({ length: 21 }, (_, index) => (
        <rect
          key={index}
          x={-42 + (index % 7) * 12}
          y={-18 + Math.floor(index / 7) * 12}
          width="12"
          height="12"
          stroke="none"
          fill={index % 2 ? "white" : "#191412"}
        />
      ))}
    </g>
  )
}

function comparison(
  title: string,
  baseline: number,
  candidate: number,
  unit: string
) {
  return (
    <div className="gc-comparison">
      <strong>{title}</strong>
      {[baseline, candidate].map((value, index) => (
        <div key={value}>
          <span>{index ? "Stronger" : "Baseline"}</span>
          <i
            style={{
              width: `${(100 * value) / Math.max(baseline, candidate)}%`,
            }}
          />
          <b>
            {value} {unit}
          </b>
        </div>
      ))}
    </div>
  )
}

export const figures = {
  prototype: (
    <figure className="gc-plate gc-prototype">
      <Glasses />
      <figcaption>
        Front view, drawn from the prototype. Follow the amber ribbon to the
        scene camera above the wearer’s right eye. The two wrapped assemblies on
        the outer rims face inward. The tape holds the wiring and mounts in
        place.
      </figcaption>
    </figure>
  ),
  side: plate(
    "Right temple, viewed from the side. The USB connector sits toward the ear; the ribbon runs toward the front of the frame. This is a sketch of the taped assembly, not a dimensioned CAD drawing.",
    <>
      <path
        d="M25 186 Q58 130 153 131L470 121L467 153L143 150Q72 148 33 191Z"
        fill="#232632"
        stroke="#938775"
      />
      <path d="M77 155Q98 143 152 142H425" stroke="#786c64" />
      <rect
        x="125"
        y="112"
        width="61"
        height="33"
        rx="3"
        fill="#a7a4a0"
        stroke="#625955"
      />
      <path
        d="M135 121h10v5h-10zM135 132h10v5h-10z"
        fill="#31314b"
        stroke="none"
      />
      <rect
        x="170"
        y="115"
        width="74"
        height="28"
        rx="4"
        fill="#22556b"
        stroke="#d2a974"
      />
      <rect
        x="228"
        y="74"
        width="160"
        height="49"
        rx="5"
        fill="#155675"
        stroke="#927d67"
      />
      <path
        d="M232 79h150M232 117h150"
        strokeDasharray="3 5"
        strokeWidth="4"
        stroke="#e1b877"
      />
      <rect
        x="282"
        y="86"
        width="25"
        height="24"
        fill="#13131a"
        stroke="#9e9687"
      />
      <rect
        x="328"
        y="88"
        width="51"
        height="23"
        fill="#858387"
        stroke="#cdc4b3"
      />
      <path
        d="M384 88Q447 90 466 76L479 96Q431 116 384 111Z"
        fill="#c7772a"
        stroke="#f3b55d"
      />
      <path d="M389 96L460 91" stroke="#ffc368" />
      <path
        d="M184 128Q272 118 352 134T477 134"
        stroke="#121115"
        strokeWidth="11"
      />
      <path
        d="M192 129C286 117 439 153 464 123"
        stroke="#dc7b5e"
        strokeWidth="3"
      />
      {[210, 248, 325].map((left) => (
        <rect
          key={left}
          x={left}
          y={left === 210 ? 108 : 70}
          width="22"
          height={left === 210 ? 49 : 88}
          rx="4"
          fill="#eee2c9"
          stroke="#ad987f"
        />
      ))}
      <g transform="rotate(-12 477 137)">
        <rect
          x="459"
          y="87"
          width="35"
          height="108"
          rx="6"
          fill="#343139"
          stroke="#948578"
        />
        <rect
          x="454"
          y="147"
          width="45"
          height="40"
          rx="5"
          fill="#eee2c9"
          stroke="#ad987f"
        />
        <circle cx="476" cy="130" r="7" fill="#ba9e82" />
      </g>
      <path
        d="M150 108V69H102M289 68V42M417 80V55H452M204 163V202H237"
        stroke="var(--gc-accent)"
      />
      {label(74, 75, "USB")}
      {label(289, 29, "Temple board")}
      {label(491, 61, "Ribbon")}
      {label(306, 209, "Frame arm")}
    </>
  ),
  layouts: plate(
    "Two placements under test. Left: 3 W illuminators travel with the horizontal webcam. Right: four physical sources stay at the display corners as the camera moves. The colored dots identify hardware, not visible light.",
    <>
      {[false, true].map((corners) => (
        <g
          key={String(corners)}
          transform={`translate(${corners ? 298 : 18} 44)`}
        >
          <rect
            y="10"
            width="244"
            height="130"
            rx="9"
            fill="#1b1b23"
            stroke="#a18970"
          />
          <rect
            x="11"
            y="21"
            width="222"
            height="106"
            fill="#39303a"
            stroke="none"
          />
          <path d="M122 140v19m-31 0h62" strokeWidth="6" />
          <rect
            x="66"
            y="-12"
            width="112"
            height="27"
            rx="9"
            fill="#232028"
            stroke="#a18970"
          />
          <circle cx="122" cy="1" r="9" fill="#111" stroke="#bdb5b3" />
          {(corners
            ? [
                [8, 17],
                [236, 17],
                [8, 133],
                [236, 133],
              ]
            : [
                [82, 1],
                [162, 1],
              ]
          ).map(([left, top]) => (
            <g key={`${left}-${top}`}>
              <circle
                cx={left}
                cy={top}
                r="10"
                fill="#5e4150"
                stroke="#edba91"
              />
              <circle cx={left} cy={top} r="4" stroke="none" fill="#fadae1" />
            </g>
          ))}
          {label(122, 193, corners ? "Screen corners" : "Webcam bar")}
        </g>
      ))}
    </>
  ),
  control: plate(
    "Research concept: one controller coordinates four sources. The question is whether each reflection can be recognized again after a blink or a head turn. No timing sequence or measured result is shown.",
    <>
      <rect
        x="22"
        y="24"
        width="230"
        height="159"
        rx="10"
        fill="#292535"
        stroke="#aa917e"
      />
      {[
        [37, 39],
        [237, 39],
        [37, 168],
        [237, 168],
      ].map(([left, top]) => (
        <g key={`${left}-${top}`}>
          <path
            d={`M137 102L${left} ${top}`}
            stroke="#efb98a"
            strokeDasharray="4 6"
          />
          <circle cx={left} cy={top} r="8" fill="#efb98a" stroke="none" />
        </g>
      ))}
      <rect
        x="77"
        y="81"
        width="120"
        height="42"
        rx="8"
        fill="var(--gc-paper)"
      />
      {label(137, 109, "Controller")}
      <path d="M271 102h40l-9 -9m9 9-9 9" className="gc-wire" />
      <path
        d="M325 107Q417 10 542 107Q426 199 325 107Z"
        fill="#d5cbc0"
        stroke="#746056"
      />
      <circle cx="431" cy="104" r="46" fill="#67574f" stroke="#342f30" />
      <circle cx="431" cy="104" r="24" fill="#171519" stroke="none" />
      <g fill="#fff6dc" stroke="none">
        <circle cx="441" cy="88" r="5" />
        <circle cx="455" cy="90" r="4" />
        <circle cx="453" cy="105" r="4" />
      </g>
      {label(137, 222, "Four lights")}
      {label(433, 222, "Which reflection?")}
    </>
  ),
  offset: plate(
    "The rings are targets. A uniform shift (left) can be recentered. Opposite misses (right) cannot be fixed by sliding the entire trace.",
    <>
      {[0, 1].map((index) => (
        <g key={index} transform={`translate(${24 + index * 268} 48)`}>
          <rect width="244" height="134" rx="12" />
          {[48, 122, 196].map((center) => (
            <g key={center}>
              <circle cx={center} cy="67" r="13" />
              <circle
                className="gc-pin"
                cx={center + (index ? Math.sign(center - 122) * 28 : 28)}
                cy="67"
                r="7"
              />
            </g>
          ))}
          {label(122, 172, index ? "Scale error" : "Offset")}
        </g>
      ))}
    </>
  ),
  dots: plate(
    "The five filled targets come first. If the edges need more attention, the four open targets complete the grid without asking the reader to repeat the first five.",
    <>
      <rect x="72" y="16" width="416" height="208" rx="13" />
      {[50, 120, 190].map((top, row) =>
        [110, 280, 450].map((left, column) => (
          <circle
            key={`${top}-${left}`}
            cx={left}
            cy={top}
            r="10"
            className={(row + column) % 2 ? undefined : "gc-pin"}
          />
        ))
      )}
    </>
  ),
  motion: (
    <figure className="gc-plate">
      {comparison(
        "Mean displayed error · recorded head motion",
        132.8,
        122.8,
        "px"
      )}
      {comparison("Missed shifts · 216 simulated jumps", 91, 151, "/ 216")}
      <figcaption>
        Lower is better in each comparison. The second test uses simulated
        jumps, not measured reading errors. Source: GazeCore desktop replay, 12
        December 2026, one person, three recordings.
      </figcaption>
    </figure>
  ),
  bridge: plate(
    "Scene video travels right. The bridge also sends camera settings back over SPI. UVC is the standard webcam interface the computer recognizes.",
    <>
      {board(22, 74, "ESP32-CAM")}
      {board(210, 74, "RP2040")}
      <path
        className="gc-wire"
        d="M162 113h48m-10-9 10 9-10 9M350 113h57m-10-9 10 9-10 9"
      />
      <rect x="407" y="70" width="129" height="82" rx="8" />
      <path d="M397 160H546L538 167H404Z" />
      {label(187, 54, "SPI")}
      {label(380, 54, "USB")}
      {label(92, 205, "Scene")}
      {label(280, 205, "Pico firmware")}
      {label(470, 205, "Laptop")}
      {label(471, 119, "UVC")}
    </>
  ),
  bench: (
    <figure className="gc-plate">
      <table>
        <caption>What reached the laptop</caption>
        <thead>
          <tr>
            <th scope="col">Picture size</th>
            <th scope="col">Requested</th>
            <th scope="col">Decoded</th>
          </tr>
        </thead>
        <tbody>
          {[
            ["640 × 480", 60, 56.86],
            ["1280 × 720", 45, 28.81],
            ["1920 × 1080", 20, 13.19],
            ["2048 × 1536", 15, 9.42],
          ].map(([size, request, measured]) => (
            <tr key={size}>
              <th scope="row">{size}</th>
              <td>{request}</td>
              <td>{measured}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <figcaption>
        Frames per second after the bridge fix. Four of 16 modes tested on the
        OV3660 scene camera, ten seconds each, using FFmpeg on macOS. These are
        camera results, not the rate or accuracy of whole-headset gaze tracking.
      </figcaption>
    </figure>
  ),
  hub: plate(
    "One upstream cable, three USB devices. The ESP camera reaches the hub through its bridge, not directly over SPI. Signal diagram, not a pinout.",
    <>
      {["Left eye", "Scene bridge", "Right eye"].map((title, index) => (
        <g key={title} transform={`translate(0 ${index * 78})`}>
          <rect x="15" y="19" width="151" height="54" rx="9" />
          {label(90, 53, title)}
          <path
            className="gc-wire"
            d={`M166 46C209 46 190 ${106 - index * 60} 232 ${106 - index * 60}`}
          />
        </g>
      ))}
      {board(232, 87, "USB hub")}
      <path className="gc-wire" d="M372 124H468" />
      <rect x="468" y="108" width="42" height="32" rx="5" />
      <path d="M510 112h25v24h-25" />
      {label(469, 178, "To laptop")}
    </>
  ),
  parallax: plate(
    "Top view. Both targets lie on the same line from the eye. The displaced camera sees the near target at a larger angle than the far target.",
    <>
      <path d="M80 61H500M80 194H500" strokeDasharray="6 7" />
      <path className="gc-wire" d="M222 61L80 194 482 61" />
      <circle cx="80" cy="61" r="14" />
      <circle cx="80" cy="61" r="5" className="gc-pin" />
      <rect
        x="63"
        y="182"
        width="34"
        height="24"
        rx="4"
        fill="var(--gc-paper)"
      />
      {[222, 482].map((left) => (
        <circle key={left} cx={left} cy="61" r="9" className="gc-pin" />
      ))}
      {label(80, 32, "Eye")}
      {label(80, 232, "Camera")}
      {label(222, 32, "Near")}
      {label(482, 32, "Far")}
    </>
  ),
  fixture: plate(
    "The rigid Y, seen from above. Cards are drawn face-on for clarity. Measure from the shared junction C. Keep the three cards fixed relative to one another.",
    <>
      <path
        d="M110 185L280 126 450 185M280 126V48M215 48H345"
        strokeWidth="7"
        stroke="var(--gc-accent)"
      />
      <circle cx="280" cy="126" r="7" fill="var(--gc-paper)" />
      {card(110, 179, -18)}
      {card(450, 179, 18)}
      {card(280, 48, 0)}
      {label(305, 124, "C")}
      {label(110, 236, "Left eye")}
      {label(450, 236, "Right eye")}
      {label(437, 55, "ESP card on T")}
      <path d="M355 49h21" />
    </>
  ),
  fit: plate(
    "The first fixation changes the correction. The second measures it. The dashed line shows the change in target position, not a recorded gaze path.",
    <>
      <rect x="70" y="14" width="420" height="218" rx="12" />
      <path strokeDasharray="6 6" d="M180 152L380 71" />
      <circle cx="180" cy="152" r="23" fill="#b83329" />
      <circle cx="180" cy="152" r="6" fill="white" />
      <circle cx="380" cy="71" r="23" fill="var(--gc-paper)" />
      <circle className="gc-pin" cx="380" cy="71" r="6" />
      {label(180, 208, "1 · Align")}
      {label(380, 128, "2 · Check")}
    </>
  ),
  plane: plate(
    "Four identified corners map a tilted image to a rectangle. The highlighted point is the intersection of the diagonals in both views.",
    <>
      <path d="M30 72L218 30V192L30 168ZM335 30H529V192H335Z" />
      <path
        d="M30 72L218 192M30 168L218 30M335 30L529 192M335 192L529 30"
        opacity=".4"
      />
      <path className="gc-wire" d="M247 114h58l-12-12m12 12-12 12" />
      <circle cx="100" cy="117" r="9" className="gc-pin" />
      <circle cx="432" cy="111" r="9" className="gc-pin" />
      {label(124, 231, "Camera view")}
      {label(432, 231, "Display")}
    </>
  ),
  timing: plate(
    "A turn seen at three moments. The eye observation falls between scene frames. A still desk can conceal a timing mismatch that becomes obvious during movement.",
    <>
      {label(70, 79, "Scene")}
      {label(70, 175, "Eye")}
      <path d="M137 72H520M137 168H520" />
      {[172, 338, 504].map((left) => (
        <rect
          key={left}
          x={left - 10}
          y="62"
          width="20"
          height="20"
          fill="var(--gc-paper)"
        />
      ))}
      <path className="gc-wire" strokeDasharray="4 7" d="M258 58V168" />
      <circle cx="258" cy="168" r="9" className="gc-pin" />
      {label(172, 40, "Before")}
      {label(338, 40, "After")}
      {label(493, 40, "Latest")}
      {label(258, 216, "Fixation sample")}
    </>
  ),
  glint: plate(
    "The dark pupil and the small corneal reflection are different features. Both can move in the camera image. This is a schematic, not a recorded eye.",
    <>
      <path
        d="M45 125Q241 -64 515 125Q258 309 45 125Z"
        fill="#bcb2a6"
        stroke="#5e4940"
      />
      <circle cx="268" cy="124" r="88" fill="#605550" stroke="#392c2b" />
      <circle cx="268" cy="124" r="48" fill="#151212" stroke="#f9ac76" />
      <circle cx="301" cy="92" r="10" fill="white" stroke="white" />
      <path
        d="M308 86L367 32H432M268 124L155 213H109"
        stroke="#d6854d"
        strokeWidth="3"
      />
      {label(469, 39, "Glint")}
      {label(71, 220, "Pupil")}
    </>
  ),
  lamp: (
    <figure className="gc-plate">
      <a
        href="https://www.waveshare.com/product/infrared-led-board-b.htm"
        referrerPolicy="no-referrer"
      >
        <Image
          unoptimized
          referrerPolicy="no-referrer"
          width={1440}
          height={1080}
          src="https://www.waveshare.com/media/catalog/product/i/n/infrared-led-board-b-1_2.jpg"
          alt="Waveshare 3 W infrared LED board for night vision"
        />
        Reference photo: Waveshare Infrared LED Board (B) ↗
      </a>
      <figcaption>
        Example of the board class, not a photograph of our original unit. For
        the exposure risks, see{" "}
        <a href="https://www.icnirp.org/en/frequencies/infrared/index.html">
          ICNIRP’s infrared guidance ↗
        </a>
        .
      </figcaption>
    </figure>
  ),
  filter: plate(
    "Crossed sheets suppress visible light within their working band. Infrared transmission depends on the material and wavelength. Dashes indicate a path to test, not a measured efficiency.",
    <>
      <path d="M26 94H322" stroke="#df9360" strokeWidth="5" />
      <path
        strokeDasharray="8 7"
        d="M26 154H494"
        stroke="#be8eaf"
        strokeWidth="5"
      />
      {[166, 322].map((left, index) => (
        <g key={left} transform={`translate(${left} 124) skewY(-14)`}>
          <rect x="-36" y="-71" width="72" height="142" fill="#8d807d55" />
          {[-24, -12, 0, 12, 24].map((position) => (
            <path
              key={position}
              d={index ? `M-25 ${position * 2}h50` : `M${position} -56v112`}
              opacity=".7"
            />
          ))}
        </g>
      ))}
      {label(65, 78, "Visible")}
      {label(67, 187, "Near IR")}
      {label(166, 230, "0°")}
      {label(322, 230, "90°")}
      {label(443, 85, "Blocked")}
      {label(461, 191, "Measure")}
    </>
  ),
}
