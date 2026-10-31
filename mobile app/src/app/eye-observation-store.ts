import type { EyeObservation } from "../cameras/types"

export class EyeObservationStore {
  private observation: EyeObservation | null = null
  private listeners = new Set<() => void>()

  getSnapshot = () => this.observation

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  publish(observation: EyeObservation) {
    this.observation = observation
    this.listeners.forEach((listener) => listener())
  }
}
