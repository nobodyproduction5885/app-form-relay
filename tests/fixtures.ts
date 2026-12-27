import type { FormSpec } from "../src/domain/types.ts";

export function projectIntakeForm(): FormSpec {
  return {
    schemaVersion: "1.0",
    formId: "project-intake",
    version: 1,
    title: "Project intent and constraints",
    description: "Define the intended outcome and the constraints that should guide the work.",
    submitLabel: "Use these decisions",
    cancelLabel: "Not now",
    presentation: {
      mode: "stepper",
      density: "comfortable",
      showProgress: true,
      reviewBeforeSubmit: true,
      persistDraft: false
    },
    pages: [
      {
        id: "intent",
        title: "Intent",
        fieldIds: ["primary_goal", "public_release"]
      },
      {
        id: "constraints",
        title: "Constraints",
        fieldIds: ["priorities", "release_channel", "budget", "notes"]
      }
    ],
    fields: [
      {
        id: "primary_goal",
        type: "single_choice",
        label: "What is the primary goal?",
        required: true,
        options: [
          { value: "research", label: "Research feasibility" },
          { value: "prototype", label: "Build a prototype" },
          { value: "production", label: "Build for production" }
        ]
      },
      {
        id: "public_release",
        type: "boolean",
        label: "Is a public release intended?",
        required: true
      },
      {
        id: "priorities",
        type: "multi_choice",
        label: "Which priorities should control tradeoffs?",
        required: true,
        validation: { minSelections: 1, maxSelections: 3 },
        options: [
          { value: "speed", label: "Development speed" },
          { value: "security", label: "Security" },
          { value: "portability", label: "Portability" },
          { value: "ux", label: "User experience" }
        ]
      },
      {
        id: "release_channel",
        type: "single_choice",
        label: "What is the first public release channel?",
        required: true,
        visibleWhen: {
          fieldId: "public_release",
          operator: "equals",
          value: true
        },
        options: [
          { value: "chatgpt", label: "ChatGPT plugin" },
          { value: "github", label: "Public GitHub release" },
          { value: "website", label: "Nobodyworld website" }
        ]
      },
      {
        id: "budget",
        type: "number",
        label: "Maximum initial infrastructure budget per month",
        required: false,
        validation: { minimum: 0, maximum: 1000, step: 10 }
      },
      {
        id: "notes",
        type: "long_text",
        label: "Additional constraints",
        validation: { maxLength: 1000 }
      }
    ]
  };
}
