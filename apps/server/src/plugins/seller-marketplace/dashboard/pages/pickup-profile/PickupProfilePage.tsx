import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Page,
  PageActionBar,
  PageBlock,
  PageLayout,
  PageTitle,
  api,
  useChannel,
  usePermissions,
} from "@/vdb/index.js";
import React, { useCallback, useEffect, useState } from "react";
import { ActiveChannelBound, STALE_CHANNEL_MESSAGE, useChannelWriteGuard } from "../../channel-binding.js";
import { PlatformPickupProfileView } from "./PlatformPickupProfileView.js";
import { pickupProfileMode } from "./platform-pickup-controller.js";

import {
  MY_SELLER_PICKUP_PROFILE_QUERY,
  SET_MY_SELLER_PICKUP_COORDINATES_MUTATION,
  UPSERT_MY_SELLER_PICKUP_PROFILE_MUTATION,
} from "../../gql/operations.js";

interface PickupProfileView {
  contactName: string;
  contactPhone: string;
  addressLine1: string;
  addressLine2?: string | null;
  landmark?: string | null;
  city: string;
  district: string;
  stateCode: string;
  postalCode: string;
  latitude?: number | null;
  longitude?: number | null;
  coordinateAccuracyM?: number | null;
  coordinatesCapturedAt?: string | null;
  hasPickupPoint: boolean;
}

interface FormState {
  contactName: string;
  contactPhone: string;
  addressLine1: string;
  addressLine2: string;
  landmark: string;
  city: string;
  district: string;
  stateCode: string;
  postalCode: string;
}

const EMPTY_FORM: FormState = {
  contactName: "",
  contactPhone: "",
  addressLine1: "",
  addressLine2: "",
  landmark: "",
  city: "",
  district: "",
  stateCode: "",
  postalCode: "",
};

function toForm(profile: PickupProfileView): FormState {
  return {
    contactName: profile.contactName,
    contactPhone: profile.contactPhone,
    addressLine1: profile.addressLine1,
    addressLine2: profile.addressLine2 ?? "",
    landmark: profile.landmark ?? "",
    city: profile.city,
    district: profile.district,
    stateCode: profile.stateCode,
    postalCode: profile.postalCode,
  };
}

/**
 * Seller-facing pickup profile (ADR-017 §3, §8.4). The seller's shop is the warehouse, so this
 * address is where riders or couriers collect parcels. The pickup point is captured only after an
 * explicit tap, from the seller's own device.
 */
/**
 * Starts over when the Dashboard's active Channel changes, without a browser reload. The Default Channel shows the
 * platform operators' read-only view of every seller's profile (DEC-097); a seller Channel shows the seller's own
 * editable profile, unchanged.
 */
export function PickupProfilePage() {
    return (
        <ActiveChannelBound>
            <PickupProfileModeSwitch />
        </ActiveChannelBound>
    );
}

function PickupProfileModeSwitch() {
    const { activeChannel } = useChannel();
    const { hasPermissions } = usePermissions();
    const mode = pickupProfileMode(activeChannel?.code);
    if (mode === "platform") return <PlatformPickupProfileView />;
    if (mode === "seller") {
        // The nav item is also shown to platform operators, who have no pickup profile of their own to edit here.
        if (!hasPermissions(["ManageSellerPickupProfile"])) {
            return (
                <Page pageId="seller-marketplace-pickup-profile">
                    <PageTitle>Pickup Profile</PageTitle>
                    <PageLayout>
                        <PageBlock column="main" blockId="seller-pickup-profile-no-access" layout="bare">
                            <p className="text-sm text-muted-foreground">
                                Pickup profiles are managed by each seller in its own channel. To inspect a seller's
                                profile, switch to the Default channel.
                            </p>
                        </PageBlock>
                    </PageLayout>
                </Page>
            );
        }
        return <PickupProfilePageContent />;
    }
    return null;
}

function PickupProfilePageContent() {
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [profile, setProfile] = useState<PickupProfileView | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const channelStillActive = useChannelWriteGuard();

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = (await api.query(MY_SELLER_PICKUP_PROFILE_QUERY)) as {
        mySellerPickupProfile: PickupProfileView | null;
      };
      setProfile(res.mySellerPickupProfile);
      setForm(
        res.mySellerPickupProfile
          ? toForm(res.mySellerPickupProfile)
          : EMPTY_FORM,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to load the pickup profile.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setField =
    (key: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const handleSave = async () => {
    if (!channelStillActive()) {
      setErrorMessage(STALE_CHANNEL_MESSAGE);
      return;
    }
    setSaving(true);
    setErrorMessage(null);
    setNotice(null);
    try {
      const res = (await api.mutate(UPSERT_MY_SELLER_PICKUP_PROFILE_MUTATION, {
        input: {
          ...form,
          addressLine2: form.addressLine2.trim() || null,
          landmark: form.landmark.trim() || null,
        },
      })) as { upsertMySellerPickupProfile: PickupProfileView };
      setProfile(res.upsertMySellerPickupProfile);
      setForm(toForm(res.upsertMySellerPickupProfile));
      setNotice("Pickup profile saved.");
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to save the pickup profile.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCapture = () => {
    setErrorMessage(null);
    setNotice(null);
    if (!channelStillActive()) {
      setErrorMessage(STALE_CHANNEL_MESSAGE);
      return;
    }
    if (!navigator.geolocation) {
      setErrorMessage("This browser cannot read your location.");
      return;
    }
    setCapturing(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          const res = (await api.mutate(
            SET_MY_SELLER_PICKUP_COORDINATES_MUTATION,
            {
              input: {
                latitude: position.coords.latitude,
                longitude: position.coords.longitude,
                accuracyM: position.coords.accuracy,
              },
            },
          )) as { setMySellerPickupCoordinates: PickupProfileView };
          setProfile(res.setMySellerPickupCoordinates);
          setNotice("Pickup point captured.");
        } catch (err) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : "Unable to save the pickup point.",
          );
        } finally {
          setCapturing(false);
        }
      },
      () => {
        setCapturing(false);
        setErrorMessage(
          "Location permission was denied or unavailable. You can retry any time.",
        );
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  };

  const field = (
    key: keyof FormState,
    label: string,
    placeholder?: string,
    span2 = false,
  ) => (
    <div className={span2 ? "space-y-1 sm:col-span-2" : "space-y-1"}>
      <label className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <Input
        value={form[key]}
        onChange={setField(key)}
        placeholder={placeholder}
        disabled={loading}
      />
    </div>
  );

  return (
    <Page pageId="seller-marketplace-pickup-profile">
      <PageTitle>Pickup Profile</PageTitle>
      <PageActionBar>
        <Button
          variant="outline"
          onClick={() => void load()}
          disabled={loading}
        >
          Refresh
        </Button>
        <Button onClick={() => void handleSave()} disabled={saving || loading}>
          Save Profile
        </Button>
      </PageActionBar>
      <PageLayout>
        <PageBlock
          column="main"
          blockId="seller-pickup-profile-form"
          layout="bare"
        >
          <div className="space-y-4">
            {errorMessage && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                {errorMessage}
              </div>
            )}
            {notice && (
              <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
                {notice}
              </div>
            )}
            <Card>
              <CardHeader>
                <CardTitle>Shop address and contact</CardTitle>
                <CardDescription>
                  Your shop is your warehouse. Riders and couriers collect
                  parcels here and call the contact below. The pincode is also
                  your ship-from pincode. This data is shared only with the
                  delivery partner at dispatch.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-2">
                {field("contactName", "Contact name")}
                {field(
                  "contactPhone",
                  "Contact phone",
                  "10-digit mobile or +country code",
                )}
                {field("addressLine1", "Address line 1", undefined, true)}
                {field(
                  "addressLine2",
                  "Address line 2 (optional)",
                  undefined,
                  true,
                )}
                {field("landmark", "Landmark (optional)", undefined, true)}
                {field("city", "City")}
                {field("district", "District")}
                {field("stateCode", "State code", "e.g. KA")}
                {field("postalCode", "Pincode", "6 digits")}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Pickup point</CardTitle>
                <CardDescription>
                  Stand at your pickup point and tap the button. Your device
                  location is read only when you tap, and is used to guide the
                  rider to your door. Changing the address clears the saved
                  point.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  {profile?.hasPickupPoint
                    ? `Captured${
                        profile.coordinatesCapturedAt
                          ? ` on ${new Date(profile.coordinatesCapturedAt).toLocaleString()}`
                          : ""
                      }${
                        profile.coordinateAccuracyM != null
                          ? ` (accuracy about ${Math.round(profile.coordinateAccuracyM)} m)`
                          : ""
                      }.`
                    : profile
                      ? "Not captured yet."
                      : "Save the address first, then capture the pickup point."}
                </p>
                <Button
                  variant="outline"
                  onClick={handleCapture}
                  disabled={!profile || capturing || saving}
                >
                  {profile?.hasPickupPoint
                    ? "Recapture pickup point"
                    : "I am at my pickup point"}
                </Button>
              </CardContent>
            </Card>
          </div>
        </PageBlock>
      </PageLayout>
    </Page>
  );
}
