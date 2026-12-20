export type RemoteSetupProgressProps = {
  singleMode?: boolean
  step: number
  replaying: boolean
  allowedSteps: number[]
  onStepChange: (step: number) => void
}
