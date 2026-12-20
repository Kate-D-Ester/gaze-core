import type { Setup } from "../home/setups.types"
import type { Article } from "./articles.types"

export const articles = {
  webcam: {
    intro:
      "A dot can sit perfectly in the middle of a page and still miss every link in the margins. We needed a quick way to tell when a short calibration was enough.",
    sections: [
      [
        "offset",
        "The center hides two different errors",
        "Imagine looking at a word on the left and seeing the dot land even farther left. Now try a word on the right. If the dot overshoots to the right, shifting every estimate by the same amount will improve one side and make the other worse.",
        "Now move the whole trace a little to the right. The middle word is wrong, but so are both margins, by roughly the same amount. The two recordings might have the same average error. Only the second one makes sense to fix by shifting the whole trace.",
        "That distinction changed what we ask someone to do when a session starts going wrong. Before repeating setup, look at the center, then each side. Which way did the dot miss? That’s often more useful than knowing how far it missed on average.",
      ],
      [
        "dots",
        "Four dots we didn’t want to ask for",
        "The quickest way to shorten a nine-dot setup is to remove four dots. The hard part is deciding when the reader will pay for that shortcut later.",
        "We went back to a webcam session that included a separate accuracy check. On that recording, stopping at five dots would have raised the error from 125.9 to 142.8 CSS pixels. Those figures use a measure called RMS, which gives extra weight to large misses. The shorter setup would have saved a few seconds at the cost of worse tracking for that person.",
        "So the reader starts with the center and four corners. If more coverage is needed, the first five holds still count. The four additional dots appear between the corners. Nobody has to start over just because we need a closer look at the edges.",
      ],
      [
        null,
        "A blink looked like a glance",
        "A face can stay in frame even when a lid covers half the iris. We saw estimates move as the opening between the lids changed. Treating every detected face as a clean pair of eyes let those frames pull the cursor away from the text.",
        "Reject every narrow eye image and another problem appears. Look down at the last line of a paragraph. Your upper lids follow your eyes. A camera above the screen sees less of each eye just when you are trying to finish the sentence.",
        "We needed to test three moments separately: reading the bottom line, closing the eyes, and finding the next word after reopening them. A trace that stays perfectly still during a blink can look convincing on video. It tells us nothing about whether the reader returned to the same word.",
      ],
      [
        "motion",
        "The steadier cursor that missed more glances",
        "Try two movements. First, look at a word while turning your head. Then repeat the turn, but glance at the next column halfway through. In the first case the cursor should stay put. In the second, a cursor that stays put is wrong. A demo of the first movement alone would have made us choose the wrong version.",
        "A stronger filter looked promising on three recordings from the same person. We replayed 5,960 valid estimates from 6,188 attempts. Mean displayed error during motion dropped by 10 CSS pixels. But what if the reader actually looked away during a turn?",
        "We added known 600-pixel jumps to recorded motion. The stronger filter missed 60 more changes than the baseline. We kept it experimental. The raw estimate still averaged 189.5 pixels of error across the movement samples. Smoothing the displayed cursor didn’t improve that measurement.",
      ],
      [
        null,
        "When to recenter",
        "If the entire trace drifts after you change posture, try the one-dot recenter. Look at a fresh target on each side. If the center improved but the corners got worse, undo the change. Check that the camera is still where it was during setup before repeating the grid.",
        "On a phone even turning the device can change the experiment. The camera that was above the page may now be beside it. Returning to a familiar orientation and restoring its profile saves work, but we still check it against a new target.",
        "We now separate stillness, movement and the return to neutral in our checks. Repeat after saving and reopening a profile. A different camera, resolution, phone orientation or viewport can invalidate the mapping. A profile that works at the desk isn’t evidence that it works while turning.",
      ],
    ],
  },
  glasses: {
    intro:
      "At arm’s length, the gaze dot looked convincing. Across the room, it could miss a sign by a wide margin. Before we could trust a point in the video, we had to question the cameras, the cable, the glasses and even the way we tested them.",
    sections: [
      [
        "prototype",
        "What we could salvage from two broken webcams",
        "We took apart two old webcams, got the camera boards working again and mounted one low on each outer rim, facing the eyes. The ESP32-CAM looks out above the wearer’s right eye. In a front view, that’s the lens on your left. Its job is to show what the wearer can see, not to find a pupil.",
        "The three views barely resemble one another. In two of them, a blink can fill the picture. In the third, you might see an entire workbench. Pick up a screwdriver, and only the outward camera sees the tool. Only the two inward cameras see the glance that came before your hand moved.",
        "We wanted to put a dot on the tool the wearer looked at, at the instant they looked at it. That last part proved harder than getting all three pictures onto a laptop.",
      ],
      [
        "bridge",
        "The room arrived late",
        "Our wireless ESP32-CAM feed dropped frames and lagged. A stationary desk was a poor test: the picture of the desk from a moment ago looked just like the current one. Turn your head between two tools and the difference becomes obvious. The eyes have moved on while the screen is still showing the first tool.",
        "We replaced the wireless hop with SPI, a wired connection between boards. The ESP32-CAM sends compressed frames to an RP2040-Zero running our Raspberry Pi Pico firmware. It presents the stream to the laptop as a standard USB video camera (UVC). The first VGA build delivered about 25 frames per second on the test Mac across three reopen checks. That measures the bridge, not the latency of all three cameras together.",
        "The part a wearer notices is what disappeared. There’s no camera network to join, stream address to enter or video conversion service to start on the laptop. The scene camera appears in the same camera picker as an ordinary webcam.",
      ],
      [
        "bench",
        "The camera offered 45 frames a second and showed none",
        "In one early HD test the laptop could select the camera and request 45 frames per second. Then the picture froze. The camera was producing images. Every compressed frame was larger than the space the bridge expected it to use, so every one was rejected.",
        "We changed the bridge to accept larger frames within its available memory. A detailed scene could take longer to arrive, but we no longer had to lose the whole picture just because the requested rate was too ambitious.",
        "That failure changed what we counted. A mode listed in a menu tells us what the computer can request. A frame decoded on the laptop tells us that a picture actually made it through. We measured all 16 sizes offered by the OV3660 build, then ran longer checks at the two highest resolutions.",
        "There was another catch. Some of the faster modes cropped the view. A desk lamp visible in the corner at one setting could disappear at another. For glasses, a faster camera that cuts off the object of interest can be a worse camera.",
      ],
      [
        "hub",
        "Getting down to one cable",
        "We bought a small Portronics USB hub on Amazon for about ₹150–170 at the time. The sockets and plugs took up more room than the board. We removed the downstream USB sockets and soldered the camera leads directly to the hub board.",
        "Two eye cameras and the USB bridge now share one cable to the laptop. The computer still sees three cameras. The hub brings the wires together; it doesn’t synchronize exposure or combine three images into a single frame.",
        "That distinction matters after you unplug the glasses. Seeing three previews again is a good first check. The next is to cover each lens in turn and confirm that the expected preview goes dark. Two similar eye cameras can be in the wrong roles while both pictures look perfectly sharp.",
      ],
      [
        "lamp",
        "The light had to travel with the glasses",
        "The two inward-facing cameras needed a consistent view of the eyes as the wearer moved between a bright window and a dim desk. Our early experiments included a 3 W Raspberry Pi night-vision illuminator. A board meant to light a whole scene took up valuable space on a pair of glasses.",
        "We changed the wearable from the earlier higher-voltage LEDs to small surface-mounted infrared LEDs, often called SMD LEDs. They fit along the rim without hanging a night-vision board beside each eye. The separate desktop webcam still uses 3 W illuminators.",
        "Smaller does not mean eye-safe. Neither a power label nor the absence of discomfort measures exposure. We have not established a safe operating range. The LEDs need an optical safety assessment at the closest possible viewing distance, including prolonged exposure and a controller stuck on. Until that is done, these are bench prototypes, not instructions for illuminating anyone’s eyes.",
      ],
      [
        "filter",
        "What we learned from VHS tape",
        "We put a strip of old VHS tape over an inward-facing camera lens, not across the wearer’s field of view. The dark tape cut visible light and still passed some near-infrared. It also removed so much of the signal we wanted that the image became difficult to use. Increasing illumination to compensate would have made the exposure question worse.",
        "Our wearable now uses two linear polarizing sheets, turning one a quarter turn relative to the other. The first selects one polarization. The second rejects that direction where both sheets work well. With our samples we could suppress the visible scene while retaining a usable infrared image.",
        "The 90° angle alone doesn’t select infrared. Some sheets also block the wavelength we need. Before choosing a filter we need to compare the same bench target at fixed camera exposure with no filter, the tape and the crossed pair, under visible and infrared light separately. We don’t yet have a transmission curve for our sheets.",
      ],
      [
        "side",
        "What the tape and ties taught us about the mount",
        "Viewed from the front, most of the work seems to sit on the rims. Turn the prototype sideways and a second layer comes into view: a board along the temple, an amber ribbon running toward the camera, a bundle of leads and a USB connector. The tape lets us move a part on the bench before committing to a permanent mount.",
        "That freedom becomes a problem when someone takes the glasses off by one arm. Even a small change in the position of an eye camera can make a saved setup unreliable. The CAD work here is about repeatability: holding the camera and filter together, leaving room for the cable to bend and keeping the assembly clear of the wearer’s view. The drawing shows the hand-built prototype, not a finished enclosure.",
      ],
      [
        "parallax",
        "Three different ways to miss a target",
        "In our earlier setup, looking left could send the dot farther left than the target. Looking right could push it too far right. Sometimes the vertical response was stranger still: the wearer looked down and the point went up. Those mistakes needed different tests from the near-versus-far problem.",
        "Moving the whole overlay to the right might rescue the left target, but it would make the right one worse. A reversed direction sent us back to the camera assignments, rotation and mirroring. For a miss that changed with distance, we needed a different way to look at the problem.",
        "Hold a finger in front of a distant object and close one eye at a time. The finger appears to jump against the background. A scene camera mounted a few centimeters from your eye has its own view too. A correction learned at arm’s length may be wrong across the room.",
        "That’s parallax. Vergence describes how the eyes turn toward each other for a close target. Lens distortion is a third effect: it changes how a direction lands in the image, especially near the edges. Correcting the lens alone cannot tell us how far away a target is.",
      ],
      [
        "fixture",
        "Why we bent a piece of wire into a Y",
        "We had been asking a person to sit through setup for things that belonged to the glasses. A lens bends the image in the same way when somebody else puts the frame on. The distance between two firmly mounted cameras doesn’t change because the wearer has changed. We could do that work before anyone wore the rig.",
        "At the bench we move a printed pattern through each camera’s view, straight on and tilted. It’s easy to get a beautiful image in the middle while leaving the corners barely tested. We check coverage along all four sides and into the corners. The nine positions in the lens report describe the camera. They are not nine places a wearer has to look.",
        "Then we mount two small checker cards where the eyes would be, facing the inward cameras. A wire from the junction runs forward to a T that holds a third card facing the ESP. We measure the card sizes and their distances from the junction. Now three cameras that can’t see the same board have a common ruler.",
        "The hinge point of the whole experiment is whether that Y stays rigid. If one card twists while we move the fixture, each individual picture can still look good, but the three cards no longer describe the same object. We move the entire assembly together and mark the camera mounts so we can return to the same physical setup.",
      ],
      [
        "fit",
        "One point to fit, one to check",
        "The wire comes off before the glasses go on. A new wearer looks around briefly so both eyes are visible through their normal range of movement. Then they look at the white center of the red circle on a large card and confirm with a pinch, click or press of the space bar. They don’t have to point at the circle or follow their hand with their eyes.",
        "The next circle appears up and to the right. It has a different job. The first hold personalizes the fit; the second asks whether that fit works somewhere else. We leave the fit alone while we check it. Otherwise we could make the dot land on the answer and call that success.",
        "We keep the headset measurement separate from the wearer’s profile. A new person can use the same measured frame. Someone returning to the same camera setup and mount marks can select their saved fit and skip the targets. If a camera has moved or the optics have changed, the old bench measurement no longer describes the rig.",
      ],
      [
        null,
        "The test that matters is across the room",
        "A gaze dot on a video says where to look in that picture. It doesn’t tell us whether the wearer was looking at the reflection in a window or a tree beyond it. Depth testing needs a physical reference. That’s why we distinguish an ordinary video overlay from a session with a measured card.",
        "Our acceptance plan goes back to the original failure. Keep one fit. Put independent targets about 35 cm away, at a desk distance of 65 cm, and across the room at 2–5 m. Check the center, sides and diagonals at each distance. Write down which direction the point missed, the worst miss, and how often there was no estimate at all.",
        "Then take the glasses off, put them back on and repeat. A system that works only until the wearer takes a break hasn’t delivered the everyday experience we want. The short fitting flow is implemented. We still need those physical checks across wearers before claiming that the distance problem is solved.",
      ],
    ],
  },
  display: {
    intro:
      "When someone turns their head, a stationary button moves through the glasses’ video. For a desktop session, we want the button’s position on the page, not its position in that video.",
    sections: [
      [
        "plane",
        "Find the screen in the scene",
        "A monitor looks rectangular from straight ahead. From the side, the far edge looks shorter. Simply stretching the video to the browser width maps the corners to the wrong places.",
        "We gave the marked view four distinct corners. You can see why they matter with an ordinary browser window. Put a small button near its upper-right edge and lean sideways. The button hasn’t moved a single pixel on the page. In the video it has changed position, shape and apparent size.",
        "That gave us a test a wearer can understand. Keep looking at the same button and turn slowly. The point in the video should travel with the button. The point on the page should stay still. Watching just one of those views can make correct movement look like drift.",
        "A bright display also puts the camera in a difficult spot. The desk may look perfectly exposed while glare washes out a corner of the screen. We added a full-screen view and an option for printed cards, so the boundary can remain visible even when the panel itself is hard to photograph.",
      ],
      [
        "timing",
        "Two sharp pictures can disagree",
        "Imagine a video of someone reading a list. Halfway down, they turn to look at a second display. Freeze the eye video just as they start the turn, then freeze the scene video a little later. Both pictures can be sharp, yet together they tell a story that never happened.",
        "That’s why our screen check asks for two passes over the same crosses. On the first pass the wearer holds still. On the second they keep their eyes on each cross while moving gently. If the miss only appears during movement, another stationary calibration won’t tell us much. We need to look at what changed during the turn.",
        "The end of the turn matters too. When the marked display goes out of view, a dot left on the last button can look like a long, deliberate fixation. We let an unsupported point disappear. A gap in the record is more honest than extra time assigned to the wrong button.",
      ],
      [
        null,
        "Read the coordinates in the right units",
        "In Scene, choose Open marked screen after alignment. Keep the corner cards visible. Use Check screen gaze and look at the crosses first with your head still and then with gentle movement. A change between those passes is useful evidence when diagnosing timing.",
        "The marked view uses browser CSS pixels. A point halfway across an 800-pixel viewport has an X coordinate of 400, even if the panel has many more physical pixels. This is not system-wide mouse control. The separate Screen tracker maps a close-up eye camera directly to a fixed display.",
        "There’s one more distinction when reviewing a session. Scroll the page by a paragraph. A reader can keep looking at the same spot on the glass while an entirely different sentence moves underneath. To say which sentence they saw, you need a record of what was on screen at that moment as well as the coordinates.",
      ],
    ],
  },
  infrared: {
    intro:
      "Put an infrared light beside a webcam and the two move together. Put a light at each corner of the monitor and the lights stay with the screen instead. We’re testing whether that difference could let someone sit down at a new display and start without following a single calibration dot.",
    sections: [
      [
        "glint",
        "The bright spot beside the pupil",
        "Look closely at a photograph of an eye taken near a window. You can often see the shape of the window reflected on the curved front of the eye. A small light source can make a much smaller reflection, called a glint. The dark pupil and the bright glint are different things, even when they overlap in a camera image.",
        "A desktop camera sees other reflections too. A second monitor, a lamp or the wearer’s prescription glasses can all put bright spots in the picture. Our first question is whether we can reliably recognize the reflections that belong to our equipment. Seeing a bright spot alone doesn’t tell us where a person is looking.",
      ],
      [
        "layouts",
        "Should the lights belong to the camera or the screen?",
        "Our desktop prototype still uses 3 W infrared illuminators. We’re trying two arrangements with the same basic question in mind: what stays fixed when someone adjusts their desk?",
        "In the first layout the illuminators sit along a horizontal webcam. Adjust the camera and the lights move with it. That keeps everything in one assembly, which is convenient when moving between monitors. But the camera can tilt independently of the screen.",
        "In the second layout we place one illuminator at each of the four screen corners. Moving the webcam no longer moves those four references. In exchange, we have four mounts to position, four cables to account for and a different fit each time the bezel changes. The CAD problem here is how to make those positions repeatable across displays without covering the picture.",
      ],
      [
        "control",
        "Which reflection came from which corner?",
        "Imagine a recording with several bright points clustered together. One disappears as the person turns, and another appears nearby. A still image gives us very little evidence about which light produced which spot.",
        "We’re testing coordinated software control of all four LEDs. The idea is to give the lights recognizable blinking patterns, so the software can check whether a reflection belongs to a particular corner. A nearby desk lamp won’t be following our commands.",
        "A useful test has to include interruptions. What happens when someone blinks, a frame arrives late or a reflection disappears behind the edge of a spectacle lens? We want to know when the corner identity becomes uncertain, rather than let a confident-looking cursor hide the mistake.",
      ],
      [
        null,
        "Knowing the corners is only half the question",
        "There’s a difference between recognizing a display and knowing which word a reader is looking at. Two people can sit at the same desk, see the same four lights and still have different gaze errors. The corner experiment is an attempt to remove the personal calibration routine. We haven’t demonstrated that it can replace it yet.",
        "The test we care about starts with a new person and no saved fit. Can they look at unannounced targets across the screen, lean back, turn and return to the same word? We would compare those results with a calibrated session and count the moments when no reliable reading was available. Testing against known targets lets us judge accuracy without using those targets to set up the session.",
        "The four lights in this experiment are physical infrared sources. They’re different from the four printed or on-screen markers that the outward camera on our glasses can see. The desktop experiment uses a camera facing the reader.",
      ],
      [
        null,
        "What remains on the bench",
        "Neither mounting option is a finished product. The 3 W rating describes the illuminator, not the exposure at a person’s eye. We haven’t established a safe operating range. Any assessment has to cover the full assembly, including all four sources and the possibility that software control fails. The illustrations show the research questions, not instructions for use.",
      ],
    ],
  },
} satisfies Record<Setup["slug"], Article>
