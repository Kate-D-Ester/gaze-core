// Both the browser studio and the native scene client use the same instructions.
export const rigHelp = {
  sources:
    "Use the wearer's left and right. Each camera sees its own card. Set focus, orientation and resolution before capturing. Changing a source clears this setup.",
  lock: "Remove the stand and put on the glasses. Keep your head still, look slowly around the edges, then lock each eye when ready. Use the same cameras and focus as before.",
  cards:
    "Use one loose card per lens. Show the full grid and white margin. Vary tilt and distance. Cover the center, all four edges and corners. Aim for 24 pixels per square, or 32 in dim light.",
  poses:
    "Clip the prints onto the stand. Keep the glasses fixed. Move the whole stand between poses and pause for each capture. Every camera needs a sharp view of its own card.",
  squares:
    "Measure the printed checker grid without the border. Divide its width by seven. Its height divided by five should give the same square size.",
  stem: "Measure forward from junction C to the housing and then to T. Measure grid height above C. Looking from T to C, offsets to your right are positive.",
  arm: "Measure from C to the grid center in the horizontal plane. Start angles at C → T. Looking from T to C, turn toward your right for positive angles.",
  swivel:
    "For swivels, measure the O → X edge angle from C → T. Positive tilt points the print down. For fixed clips, choose the camera side while looking along the arm from C.",
  targets:
    "Look at the real target and hold still. Use the center, four corners and a separate final check. Keep targets at least 2° apart. The last one checks accuracy independently.",
  check:
    "Check one known target after each new eye lock. This leaves the saved fit unchanged. If it fails, check the camera positions, then record several targets to refit.",
  depth:
    "For stereo depth, enter each target’s forward distance from the scene lens in mm. Measure along the camera axis. Leave every depth blank for direction only.",
  mono: "One eye tracks direction only. Choose targets near the distance you plan to use. Depth changes can shift the point.",
  privacy:
    "Only the capture buttons upload card photos. The server reads them in memory. Live tracking sends numeric measurements and keeps video on this device.",
}
export const positions = [
  "Center",
  "Upper left",
  "Upper right",
  "Lower right",
  "Lower left",
  "Left edge · tilt",
  "Right edge · tilt",
  "Top edge · tilt",
  "Bottom edge · tilt",
  "Closer · tilt",
]
export const poses = ["Level", "Turn +5°", "Turn −5°", "Tip up 5°"]
export const steps = ["Cards", "Alignment", "Measurements"]
