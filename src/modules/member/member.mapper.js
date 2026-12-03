const normalizeAvatarUrl = (url) => (typeof url === 'string' && url.startsWith('/v1/shared/')
  ? url.replace(/^\/v1/, '')
  : (url ?? null));

export class MemberMapper {
  static toMemberDto(member) {
    if (!member) return null;
    const fullName = member.fullName || member.full_name || member.profile?.fullName || null;
    const nameParts = (fullName || '').trim().split(/\s+/);
    const firstName = nameParts[0] || null;
    const lastName = nameParts.slice(1).join(' ') || null;
    const dob = member.dob || member.profile?.dob || null;
    const gender = member.gender || member.profile?.gender || null;
    const bloodGroup = member.bloodGroup || member.blood_group || member.profile?.bloodGroup || null;
    const heightCm = member.heightCm != null ? Number(member.heightCm) : (member.height_cm != null ? Number(member.height_cm) : (member.profile?.heightCm != null ? Number(member.profile.heightCm) : null));
    const weightKg = member.weightKg != null ? Number(member.weightKg) : (member.weight_kg != null ? Number(member.weight_kg) : (member.profile?.weightKg != null ? Number(member.profile.weightKg) : null));
    const insuranceTier = member.insuranceTier || member.insurance_tier || member.profile?.insuranceTier || member.wellnessTier || 'bronze';
    const wellnessScore = Number(member.wellnessScore ?? member.healthScore ?? member.wellness_score ?? member.profile?.wellnessScore ?? member.profile?.healthScore ?? 50);

    const profile = member.profile || {
      fullName,
      dob,
      gender,
      bloodGroup,
      heightCm,
      weightKg,
      insuranceTier,
      wellnessScore,
      healthScore: wellnessScore,
    };
    profile.wellnessScore = wellnessScore;
    profile.healthScore = wellnessScore;
    if (profile.avatarUrl) profile.avatarUrl = normalizeAvatarUrl(profile.avatarUrl);

    return {
      id: member.id,
      avatarUrl: normalizeAvatarUrl(member.avatarUrl ?? member.profile?.avatarUrl ?? member.avatar_url),
      email: member.email ?? null,
      emailVerified: member.emailVerified ?? false,
      status: member.status || 'active',
      fullName,
      firstName,
      lastName,
      dob,
      gender,
      biologicalSex: gender,
      bloodGroup,
      heightCm,
      weightKg,
      goal: member.goal ?? null,
      activityLevel: member.activityLevel ?? null,
      primaryRole: member.primaryRole ?? member.primary_role ?? 'patient',
      phoneE164: member.phoneE164 ?? member.phone_e164 ?? null,
      insuranceTier,
      wellnessScore,
      healthScore: wellnessScore,
      createdAt: member.createdAt || member.created_at,
      owUserId: member.owUserId ?? null,
      timezone: member.timezone || 'Asia/Kolkata',
      healthConsentAt: member.healthConsentAt ?? null,
      healthConsentVersion: member.healthConsentVersion ?? null,
      wellnessUpdatedAt: member.wellnessUpdatedAt ?? null,
      profile,
    };
  }

  static toProfileDto(member) {
    return MemberMapper.toMemberDto(member);
  }

  static toProfileUpdateDto(updated) {
    if (!updated) return null;
    return {
      fullName: updated.fullName ?? null,
      avatarUrl: updated.avatarUrl ? normalizeAvatarUrl(updated.avatarUrl) : undefined,
      dob: updated.dob ?? null,
      gender: updated.gender ?? null,
      bloodGroup: updated.bloodGroup ?? null,
      heightCm: updated.heightCm != null ? Number(updated.heightCm) : null,
      weightKg: updated.weightKg != null ? Number(updated.weightKg) : null,
      goal: updated.goal ?? null,
      activityLevel: updated.activityLevel ?? null,
      timezone: updated.timezone ?? 'Asia/Kolkata',
      insuranceTier: updated.insuranceTier || updated.wellnessTier || 'bronze',
      wellnessScore: Number(updated.wellnessScore ?? 30),
    };
  }

  static toWeightProgressDto({ currentWeightKg, initialWeightKg, netWeightChangeKg, trend, totalEntries, history }) {
    return {
      currentWeightKg,
      initialWeightKg,
      netWeightChangeKg,
      trend,
      totalEntries,
      history,
    };
  }

  static toConsentDto(consent) {
    if (!consent) return null;
    return {
      id: consent.id,
      memberId: consent.memberId || consent.member_id,
      scope: consent.scope,
      granted: Boolean(consent.granted),
      revokedAt: consent.revokedAt || consent.revoked_at || null,
      createdAt: consent.createdAt || consent.created_at,
    };
  }
}
