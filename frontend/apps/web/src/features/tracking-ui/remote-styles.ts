/** Static Tailwind primitives for remote presentation. */

export const RemoteTrialLinkStyles = `
  [color:var(--primary)] [font-size:12px] [text-decoration:none] [min-height:44px]
  inline-flex items-center
`

export const RemoteAppStyles = `
  [&.remote-app]:h-auto [&.remote-app]:min-h-svh [&.remote-app]:overflow-visible
  data-[theme=dark]:[--foreground:#f7efe6] data-[theme=dark]:[--muted-foreground:#c4b6a9]
  data-[theme=dark]:[--background:#171412] data-[theme=dark]:[--card:#221e1b] data-[theme=dark]:[--secondary:#302a26]
  data-[theme=dark]:[--border:#433a33] data-[theme=dark]:[--primary:#ebc29d] data-[theme=dark]:[--primary-foreground:#281a11]
  data-[theme=light]:[color-scheme:light] data-[theme=light]:[--foreground:#30251f] data-[theme=light]:[--muted-foreground:#705f53]
  data-[theme=light]:[--background:#f6f1ea] data-[theme=light]:[--card:#fffcf8] data-[theme=light]:[--secondary:#eee6dc]
  data-[theme=light]:[--border:#ddd1c5] data-[theme=light]:[--primary:#794523] data-[theme=light]:[--primary-foreground:#fffcf8]
  [&.remote-app]:[--surface:var(--card)] [&.remote-app]:[--accent:var(--primary)] [&.remote-app]:[--ring:var(--primary)]
  [&.remote-app]:[--muted:var(--secondary)] [&.remote-app]:[--input:var(--border)]
  [&.remote-app]:[--eye-accent:var(--primary)]
  [&_.scene-profile-row_:is(select,input)]:bg-[var(--background)] [&_.scene-profile-row_:is(select,input)]:border-[var(--line)]
  [&_.scene-profile-row_:is(select,input)]:text-[var(--ink)] [&_.scene-profile-row_:is(select,input)]:rounded-xl
  [&.remote-app]:[--popover:var(--card)] [&.remote-app]:[--popover-foreground:var(--ink)] [&.remote-app]:[--accent-foreground:var(--primary-foreground)]
  [--gutter:clamp(16px,4vw,68px)] [--rail:clamp(310px,27vw,380px)]
  [background-image:radial-gradient(ellipse_at_18%_0%,#df915515,transparent_56%),radial-gradient(ellipse_at_88%_54%,#d2945a0d,transparent_48%)]
  [&_.eye-header]:w-full [&_.eye-header]:max-w-[1550px] [&_.eye-header]:mx-auto [&_.eye-header]:px-[var(--gutter)] [&_.eye-header]:border-0
  [&_input]:accent-[var(--primary)] [&_.remote-preview]:[--preview-guide:#ffdaa9]
  [&.remote-app]:[--eye-pupil:var(--primary)] [&.remote-app]:[--card-foreground:var(--ink)] [&.remote-app]:[--secondary-foreground:var(--ink)]
  [&_.remote-preview]:[--dim:#c4b6a9] [&_.remote-preview]:[--primary:#ebc29d]
  [&_.remote-calibration]:[--dim:#c4b6a9] [&_.remote-calibration]:[--primary:#ebc29d] [&_.remote-calibration]:[--ink:#f7efe6]
  [&.remote-app]:bg-[var(--background)] [&_.eye-header]:min-h-16 [&_.eye-header]:bg-transparent
  [&_.eye-logo]:rounded-full [&_.eye-logo]:border-0 [&_.eye-logo]:bg-[var(--primary)] [&_.eye-logo]:text-[var(--primary-foreground)]
  [&_.remote-header-tools]:text-[var(--dim)]
`

export const RemoteContentStyles = `
  w-full max-w-[1550px] mx-auto px-[var(--gutter)] pt-3 pb-10
`

const studioGrid = `grid grid-cols-[minmax(0,1fr)_var(--rail)] gap-4`

export const RemoteTitleStyles = `
  ${studioGrid} items-center mb-4 max-[900px]:grid-cols-[1fr_auto] max-[900px]:gap-y-1
`

export const RemotePageHeadingStyles = `
  flex items-center gap-2 min-w-0 [&_.remote-tooltip]:[left:0]
  [&_.remote-tooltip]:[transform:none]
`

export const RemoteHeaderToolsStyles = `
  flex items-center [gap:10px] [&_.remote-tooltip]:[top:calc(100%_+_8px)]
  [&_.remote-tooltip]:[bottom:auto] [&_.remote-tooltip]:[right:0] [&_.remote-tooltip]:[left:auto] [&_.remote-tooltip]:[transform:none]
`

export const RemoteStepsStyles = `
  flex items-center gap-1 m-0 p-0 text-[var(--dim)] max-[1150px]:hidden
  [&_li.active]:text-[var(--primary)] [&_li[aria-current]]:rounded-xl [&_li[aria-current]]:bg-[var(--secondary)]
  [&_li_button:disabled]:opacity-70
`

export const RemotePickerStyles = `
  mx-auto flex max-w-[720px] flex-col items-center text-center
`

export const RemoteCardsStyles = `
  grid w-full grid-cols-3 gap-2 p-2 rounded-[22px] border border-[var(--line)] bg-[var(--card)]
  shadow-[inset_0_1px_0_#ffffff0a,0_16px_42px_-22px_#28140855] max-[680px]:grid-cols-1 max-[680px]:max-w-sm
`

export const RemoteModeCardStyles = `
  group flex w-full items-center gap-2 rounded-[14px] px-3 py-4 text-left transition-colors
  hover:bg-[var(--secondary)] focus-visible:outline-[var(--primary)] motion-reduce:transition-none
  max-[680px]:py-2 max-[680px]:gap-3
`

export const RemoteIconButtonStyles = `
  [&.primary]:w-auto [&.primary]:min-h-12 [&.primary]:h-auto [&.primary]:gap-2 [&.primary]:px-5 [&.primary]:py-3
  [&.primary]:rounded-xl [&.primary]:font-medium [&.primary]:max-w-full [&.primary:enabled:hover]:bg-[color-mix(in_srgb,var(--primary)_90%,var(--ink))]
  relative inline-flex items-center justify-center
  [flex-shrink:0] [width:44px] [height:44px] [padding:0]
  [border:1px_solid_transparent] [border-radius:6px] [background:transparent] [color:var(--dim)]
  [text-decoration:none] cursor-pointer [&:hover]:[color:var(--ink)] [&:hover]:[background:var(--secondary)]
  [&[aria-pressed="true"]]:[color:var(--ink)] [&[aria-pressed="true"]]:[background:var(--secondary)] [&.primary]:[color:var(--primary-foreground)] [&.primary]:[background:var(--primary)]
  [&:hover_>_.remote-tooltip]:[visibility:visible] [&:hover_>_.remote-tooltip]:[opacity:1] [&:focus-visible_>_.remote-tooltip]:[visibility:visible] [&:focus-visible_>_.remote-tooltip]:[opacity:1]
`

export const RemoteHintStyles = `
  relative inline-flex items-center [gap:8px]
  [color:inherit] [outline-offset:3px] [&:focus-visible]:[outline:2px_solid_var(--primary)] [&:hover_>_.remote-tooltip]:[visibility:visible]
  [&:hover_>_.remote-tooltip]:[opacity:1] [&:focus-visible_>_.remote-tooltip]:[visibility:visible] [&:focus-visible_>_.remote-tooltip]:[opacity:1]
`

export const RemoteTooltipStyles = `
  absolute [z-index:120] [bottom:calc(100%_+_8px)] [left:50%]
  [transform:translateX(-50%)] [width:max-content] [max-width:220px] [padding:7px_10px]
  [border:1px_solid_var(--line)] rounded-lg bg-[var(--secondary)] [color:var(--ink)]
  [font-size:11px] [font-weight:400] [line-height:1.5] text-center
  [visibility:hidden] [opacity:0] pointer-events-none
`

export const RemoteBottomActionsStyles = `
  flex justify-end [&_.remote-tooltip]:right-0 [&_.remote-tooltip]:left-auto [&_.remote-tooltip]:transform-none
  [padding-top:12px] [margin-top:24px] [border-top:1px_solid_var(--line)]
`

export const RemoteHelpStyles = `
  relative [&_summary]:[list-style:none] [&_summary::-webkit-details-marker]:hidden [&_a]:[color:var(--primary)]
`

export const RemoteHelpBodyStyles = `
  absolute [z-index:130] [top:calc(100%_+_8px)] [right:0]
  [width:min(320px,_calc(100vw_-_32px))] [padding:18px] [border:1px_solid_var(--line)] bg-[var(--card)] max-h-[75svh] overflow-y-auto
  [border-radius:8px] [box-shadow:0_8px_30px_#0007] [color:var(--dim)] [font-size:12px]
  [line-height:1.65] [&_strong]:[color:var(--ink)] [&_strong]:[font-weight:500] [&_p]:[margin:12px_0]
`

export const RemoteHelpLinksStyles = `
  flex [gap:16px]
`

const studioSurface = `rounded-[20px] border border-[var(--line)] bg-[var(--card)] shadow-[inset_0_1px_0_#ffffff0a,0_12px_32px_-24px_#28140866]`

export const RemoteWorkspaceStyles = `
  ${studioGrid} items-start max-[900px]:grid-cols-1 [&[hidden]]:hidden [&_>_section]:min-w-0
`

export const RemoteCameraPanelStyles = `
  ${studioSurface} px-3 [&_.remote-preview]:rounded-xl [&_.remote-panel-title]:border-0 [&_.remote-preview-footer]:border-0
`

export const RemotePanelTitleStyles = `
  flex items-center justify-between py-1 px-1
  [border-bottom:1px_solid_var(--line)] [color:var(--dim)] [&_.remote-tooltip]:[top:calc(100%_+_8px)] [&_.remote-tooltip]:[bottom:auto]
  [&_.remote-tooltip]:[left:0] [&_.remote-tooltip]:[transform:none]
`

export const RemoteCameraStatusStyles = `
  flex [gap:7px] items-center [font-size:11px]
  [text-transform:capitalize]
`

export const RemotePreviewStyles = `
  relative w-full bg-[#100e0d] overflow-hidden
  [&_video]:block [&_video]:w-full [&_video]:h-full [&_video]:object-contain
  [&.mirrored_video]:[transform:scaleX(-1)] [&.mirrored_.remote-preview-overlay]:[transform:scaleX(-1)] [&.selecting]:cursor-crosshair [&.selecting]:[touch-action:none]
  [&.selecting]:[outline:2px_solid_var(--primary)] [&.selecting]:[outline-offset:-2px]
`

export const RemotePreviewOverlayStyles = `
  absolute [inset:0] w-full h-full
  pointer-events-none
`

export const RemotePreviewPlaceholderStyles = `
  absolute inset-0 flex flex-col items-center justify-center gap-4 text-[var(--dim)] text-[13px]
  [&_svg]:text-[var(--primary)]
`

export const RemotePreviewFooterStyles = `
  flex items-center justify-between [padding:11px_14px]
  [border-bottom:1px_solid_var(--line)] [font-size:11px] [color:var(--dim)] [&_.remote-tooltip]:[left:0]
  [&_.remote-tooltip]:[transform:none]
`

export const RemoteGoodStyles = `
  [color:var(--primary)]
`

export const RemoteMutedStyles = `
  [color:var(--dim)] [font-size:12px]
`

export const RemoteHeadPanelStyles = `
  flex items-center [gap:20px] [padding:14px]
  [color:var(--dim)] [&_>_.remote-hint_.remote-tooltip]:[left:0] [&_>_.remote-hint_.remote-tooltip]:[transform:none] max-[700px]:[gap:14px]
`

export const RemoteHeadReadoutStyles = `
  flex [flex:1] justify-between [gap:12px]
  [&_strong]:[color:var(--ink)] [&_strong]:[font-weight:450] [&_strong]:[font-size:16px] [&_strong]:tabular-nums
  max-[700px]:[gap:8px] max-[700px]:[&_strong]:[font-size:15px] max-[700px]:[&_.remote-hint:last-child_.remote-tooltip]:[left:auto] max-[700px]:[&_.remote-hint:last-child_.remote-tooltip]:[right:0]
  max-[700px]:[&_.remote-hint:last-child_.remote-tooltip]:[transform:none]
`

export const RemoteControlsStyles = `
  ${studioSurface} p-[clamp(16px,1.6vw,24px)] [&_h2]:[font-family:Georgia,serif]
  [&_select]:bg-[var(--background)] [&_.remote-actions>.primary]:flex-1 [&_.remote-actions>.primary]:justify-center
  min-w-0 [&_.remote-tooltip]:left-0 [&_.remote-tooltip]:transform-none
  [&_h2]:mb-2 [&_h2]:font-serif [&_h2]:text-[34px] [&_h2]:tracking-[-0.035em] [&_h2]:leading-tight
  [&_>_p]:mb-4 [&_>_p]:text-[13px] [&_>_p]:text-[var(--dim)] [&_>_p]:leading-relaxed
  [&_select]:rounded-xl [&_select]:text-sm [&_select]:min-h-12 [&_select]:min-w-0
  [&_.eye-button]:rounded-xl [&_.eye-button]:min-h-11 [&_details_summary]:text-[13px]
  [&_.remote-actions_.remote-icon-button:last-child_.remote-tooltip]:left-auto [&_.remote-actions_.remote-icon-button:last-child_.remote-tooltip]:right-0
  [&_.remote-live-status]:tabular-nums [&_.remote-live-status]:text-sm [&_.remote-live-status]:text-[var(--ink)]
`

export const RemoteMetricsStyles = `
  tabular-nums [&_strong]:whitespace-nowrap grid grid-cols-[1.6fr_1fr] items-center gap-x-4 gap-y-2 my-5
  [&_>_:not(:first-child)_.remote-tooltip]:left-auto [&_>_:not(:first-child)_.remote-tooltip]:right-0
  [&_>_:first-child]:row-span-2 [&_>_:first-child]:border-r [&_>_:first-child]:border-[var(--line)]
  [&_>_:first-child_strong]:font-serif [&_>_:first-child_strong]:text-[clamp(42px,5vw,64px)]! [&_>_:first-child_strong]:tracking-[-0.06em]!
  [&_>_.remote-hint]:flex [&_>_.remote-hint]:flex-col [&_strong]:leading-none
  [&_>_.remote-hint]:[align-items:start] [&_>_.remote-hint]:[gap:4px] [&_strong]:[color:var(--primary)] [&_strong]:[font-weight:500]
  [&_strong]:text-[clamp(19px,5vw,26px)] [&_strong]:[letter-spacing:-0.8px] [&_small]:[font-size:11px] [&_small]:[color:var(--dim)]
  [&_.remote-hint_>_span:not(.remote-tooltip)]:[font-size:11px] [&_.remote-hint_>_span:not(.remote-tooltip)]:[color:var(--dim)]
`

export const RemoteActionsStyles = `
  flex flex-wrap items-center [gap:10px] [margin:20px_0_6px]
  [&_>_.remote-hint]:[color:var(--dim)] [&_>_.remote-hint]:[font-size:12px] [&_>_.remote-hint]:[margin-right:6px]
`

export const RemoteFieldStyles = `
  flex flex-col [gap:8px] [font-size:12px]
  [margin:18px_0] [color:var(--dim)] [&_select]:w-full [&_select]:[padding:10px]
  [&_select]:[min-height:44px] [&_select]:[color:var(--ink)] [&_select]:[background:var(--card)] [&_select]:[border:1px_solid_var(--line)]
  [&_select]:[border-radius:6px] [&_input[type="range"]]:w-full [&_input[type="range"]]:[min-height:36px] [&_input[type="range"]]:[accent-color:var(--primary)]
`

export const RemoteFieldLabelStyles = `
  flex items-center [gap:8px] [&_>_span]:[margin-left:auto]
`

export const RemoteCheckboxStyles = `
  flex items-center [gap:10px] [margin:22px_0]
  [color:var(--dim)] [font-size:12px] cursor-pointer [&_input]:[width:18px]
  [&_input]:[height:18px] [&_input]:[accent-color:var(--primary)]
`

export const RemoteCheckStyles = `
  flex items-center [gap:8px] [margin:20px_0]
  [font-size:12px] [color:var(--dim)]
`

export const RemoteLiveStatusStyles = `
  flex items-center [gap:8px] [margin:20px_0]
  [font-size:12px] [color:var(--dim)]
`

export const RemoteAlertStyles = `
  rounded-xl [overflow-wrap:anywhere] p-3 border-l-2 border-[var(--primary)] bg-[var(--secondary)] text-[var(--ink)]
  text-[13px] leading-relaxed mb-4 [&.error]:border-[#cc6854] [&.error]:bg-[#cc68541a]
`

export const RemoteSummaryStyles = `
  flex [gap:22px] [margin:22px_0] [color:var(--dim)]
  [font-size:13px]
`

export const RemoteDetailsStyles = `
  [border-top:1px_solid_var(--line)] [padding-top:12px] [margin-top:20px] [font-size:11px]
  [color:var(--dim)] [&_summary]:flex [&_summary]:[gap:8px] [&_summary]:items-center
  [&_summary]:[min-height:44px] [&_summary]:cursor-pointer
`

export const RemoteSpinStyles = `
  animate-spin motion-reduce:animate-none
`

export const RemoteCalibrationStyles = `
  fixed [z-index:100] [inset:0] [background:#090b09]
  [color:#f4f4f2]
`

export const RemoteCalibrationTopStyles = `
  absolute [top:12px] [left:18px] [right:18px]
  flex justify-between items-center [font-size:12px]
  text-[var(--dim)] tabular-nums
`
