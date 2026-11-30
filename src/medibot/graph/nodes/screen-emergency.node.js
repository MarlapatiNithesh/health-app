/**
 * LangGraph Node: Screen Emergency
 * Immediately screens the patient's incoming message against critical red-flag conditions.
 */

import { medibotConfig } from '../../config/medibot-config.js';

export function createScreenEmergencyNode() {
  return async function screenEmergencyNode(state) {
    const text = state.userMessage || '';

    for (const pattern of medibotConfig.redFlagPatterns) {
      const match = pattern.regex.exec(text);
      if (match) {
        // Check for clinical negation (e.g. "no chest pain", "without shortness of breath")
        const preceedingText = text.slice(Math.max(0, match.index - 30), match.index).trim();
        const isNegated = /\b(no|not|without|don'?t have|haven'?t had|den(y|ies)|negative for)\s*$/i.test(preceedingText);
        if (isNegated) {
          // Patient is explicitly denying this symptom (pertinent negative)
          continue;
        }

        return {
          isEmergency: true,
          emergencyDetails: {
            trigger: pattern.trigger,
            message: pattern.message,
          },
        };
      }
    }

    return {
      isEmergency: false,
      emergencyDetails: null,
    };
  };
}

