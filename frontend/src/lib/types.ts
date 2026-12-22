// Mirrors the frozen FastAPI contract in backend/main.py. Dates are ISO strings.
export type ServiceId = 1 | 2 | 3;
export type NotifStatus = "SENT" | "FAILED" | null;
export type LeadStatus = "ALLOCATED" | "PENDING_ALLOCATION";
export type PaymentStatus = "PENDING" | "SUCCESS" | "FAILED";
export type SubscriptionStatus = "ACTIVE" | "INACTIVE";
export type WebhookMode = "success" | "failed" | "duplicate" | "invalid_signature";

export interface Provider {
  id: number;
  name: string;
  monthly_quota: number;
  used_quota: number;
  remaining_quota: number;
  is_active: boolean;
  subscription_status: SubscriptionStatus;
}

export interface EnquiryRequest {
  customer_name: string;
  mobile_number: string;
  city: string;
  service_id: ServiceId;
  description: string;
  simulate_email_failure?: boolean;
}

export interface EnquiryResponse {
  lead_id: number;
  customer_name: string;
  mobile_number: string;
  city: string;
  service_id: ServiceId;
  description: string;
  status: LeadStatus;
  pending_reason: string | null;
  created_at: string;
  providers: { id: number; name: string; notification_status: NotifStatus }[];
}

export interface DashboardLead {
  lead_id: number;
  customer_name: string;
  mobile_number: string;
  city: string;
  service_id: ServiceId;
  service_name: string;
  description: string;
  assigned_at: string;
  notification_status: NotifStatus;
}

export interface DashboardProvider extends Provider {
  services: string[];
  total_leads: number;
  leads: DashboardLead[];
  pagination: {
    page: number;
    page_size: number;
    total_matching_leads: number;
    total_pages: number;
  };
}

export interface DashboardResponse {
  providers: DashboardProvider[];
  pending_leads_count: number;
  failed_notifications_count: number;
}

export interface SubscribeResponse {
  payment_id: number;
  provider_id: number;
  amount: number;
  status: "PENDING";
}

export interface WebhookResult {
  processed: boolean;
  duplicate: boolean;
  message: string;
  // Both are omitted for duplicate events.
  payment_status?: PaymentStatus;
  provider?: Provider;
}

export interface WebhookAttempt {
  http_status: number;
  response: WebhookResult | { detail: string };
}

export interface SimulateWebhookResponse extends WebhookAttempt {
  event_id: string;
  payment_id: number;
  first_attempt?: WebhookAttempt;
}

export interface AdminOverviewResponse {
  providers: Provider[];
  pending_leads: {
    id: number;
    customer_name: string;
    mobile_number: string;
    service_id: ServiceId;
    pending_reason: string | null;
    created_at: string;
  }[];
  failed_notifications: {
    id: number;
    lead_id: number;
    provider_name: string;
    attempts: number;
    error_message: string | null;
  }[];
  payments: {
    id: number;
    provider_id: number;
    amount: number | string; // a database decimal; format with Number()
    status: PaymentStatus;
    created_at: string;
    updated_at: string;
  }[];
  payment_events: {
    id: number;
    event_id: string;
    payment_id: number | null;
    event_type: "payment.succeeded" | "payment.failed";
    status: "PROCESSED_SUCCESS" | "PROCESSED_FAILED" | "IGNORED";
    payload: string;
    processed_at: string;
  }[];
}
