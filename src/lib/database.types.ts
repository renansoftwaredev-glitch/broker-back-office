
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "a2p_registrations": {
                  Row: {
                    "brand_identity_status": string | null,"brand_resubmissions": number,"brand_sid": string | null,"brand_status": string | null,"brand_type": string,"campaign_sid": string | null,"campaign_status": string | null,"checked_at": string | null,"client_id": number,"created_at": string,"fees_accepted_at": string | null,"fees_accepted_by": string | null,"fees_brand_type": string | null,"form": NonNullable<Json>,"last_error_code": string | null,"mode": string | null,"profile_sid": string | null,"rejection_codes": (string)[],"status_set_at": string | null,"status_set_by": string | null,"steps": NonNullable<Json>,"submitted_at": string | null,"twilio_account_sid": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "brand_identity_status"?: string | null,"brand_resubmissions"?: number,"brand_sid"?: string | null,"brand_status"?: string | null,"brand_type": string,"campaign_sid"?: string | null,"campaign_status"?: string | null,"checked_at"?: string | null,"client_id": number,"created_at"?: string,"fees_accepted_at"?: string | null,"fees_accepted_by"?: string | null,"fees_brand_type"?: string | null,"form"?: NonNullable<Json>,"last_error_code"?: string | null,"mode"?: string | null,"profile_sid"?: string | null,"rejection_codes"?: (string)[],"status_set_at"?: string | null,"status_set_by"?: string | null,"steps"?: NonNullable<Json>,"submitted_at"?: string | null,"twilio_account_sid"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "brand_identity_status"?: string | null,"brand_resubmissions"?: number,"brand_sid"?: string | null,"brand_status"?: string | null,"brand_type"?: string,"campaign_sid"?: string | null,"campaign_status"?: string | null,"checked_at"?: string | null,"client_id"?: number,"created_at"?: string,"fees_accepted_at"?: string | null,"fees_accepted_by"?: string | null,"fees_brand_type"?: string | null,"form"?: NonNullable<Json>,"last_error_code"?: string | null,"mode"?: string | null,"profile_sid"?: string | null,"rejection_codes"?: (string)[],"status_set_at"?: string | null,"status_set_by"?: string | null,"steps"?: NonNullable<Json>,"submitted_at"?: string | null,"twilio_account_sid"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "a2p_registrations_client_id_fkey"
      columns: ["client_id"]
isOneToOne: true
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"activities": {
                  Row: {
                    "actor_user_id": string | null,"body": NonNullable<Json>,"client_id": number,"contact_id": number | null,"created_at": string,"id": number,"opportunity_id": number | null,"type": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_user_id"?: string | null,"body"?: NonNullable<Json>,"client_id": number,"contact_id"?: number | null,"created_at"?: string,"id"?: never,"opportunity_id"?: number | null,"type": string,"updated_at"?: string
                  }
                  Update: {
                    "actor_user_id"?: string | null,"body"?: NonNullable<Json>,"client_id"?: number,"contact_id"?: number | null,"created_at"?: string,"id"?: never,"opportunity_id"?: number | null,"type"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "activities_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "activities_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "activities_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"agencies": {
                  Row: {
                    "alert_client_id": number | null,"created_at": string,"id": number,"is_demo": boolean,"name": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alert_client_id"?: number | null,"created_at"?: string,"id"?: never,"is_demo"?: boolean,"name": string,"updated_at"?: string
                  }
                  Update: {
                    "alert_client_id"?: number | null,"created_at"?: string,"id"?: never,"is_demo"?: boolean,"name"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "agencies_alert_client_id_fkey"
      columns: ["alert_client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"agency_members": {
                  Row: {
                    "agency_id": number,"created_at": string,"id": number,"role": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agency_id": number,"created_at"?: string,"id"?: never,"role": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "agency_id"?: number,"created_at"?: string,"id"?: never,"role"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "agency_members_agency_id_fkey"
      columns: ["agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"agency_offer": {
                  Row: {
                    "addons": NonNullable<Json>,"agency_id": number,"annual_discount_bp": number,"created_at": string,"faq": NonNullable<Json>,"guarantee": NonNullable<Json>,"plans": NonNullable<Json>,"terms": NonNullable<Json>,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "addons"?: NonNullable<Json>,"agency_id": number,"annual_discount_bp"?: number,"created_at"?: string,"faq"?: NonNullable<Json>,"guarantee"?: NonNullable<Json>,"plans"?: NonNullable<Json>,"terms"?: NonNullable<Json>,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "addons"?: NonNullable<Json>,"agency_id"?: number,"annual_discount_bp"?: number,"created_at"?: string,"faq"?: NonNullable<Json>,"guarantee"?: NonNullable<Json>,"plans"?: NonNullable<Json>,"terms"?: NonNullable<Json>,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "agency_offer_agency_id_fkey"
      columns: ["agency_id"]
isOneToOne: true
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"ai_rules": {
                  Row: {
                    "active": boolean,"body": string,"client_id": number,"confirmed_at": string | null,"confirmed_by": string | null,"created_at": string,"from_edit": boolean,"id": number,"proposed_by": string | null,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"body": string,"client_id": number,"confirmed_at"?: string | null,"confirmed_by"?: string | null,"created_at"?: string,"from_edit"?: boolean,"id"?: never,"proposed_by"?: string | null,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"body"?: string,"client_id"?: number,"confirmed_at"?: string | null,"confirmed_by"?: string | null,"created_at"?: string,"from_edit"?: boolean,"id"?: never,"proposed_by"?: string | null,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_rules_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"ai_runs": {
                  Row: {
                    "client_id": number,"cost_microcents": number,"created_at": string,"door": string,"error_code": string | null,"finished_at": string | null,"id": number,"input_tokens": number,"model": string,"month": string,"output_tokens": number,"started_at": string,"status": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"cost_microcents"?: number,"created_at"?: string,"door": string,"error_code"?: string | null,"finished_at"?: string | null,"id"?: never,"input_tokens"?: number,"model": string,"month": string,"output_tokens"?: number,"started_at"?: string,"status"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"cost_microcents"?: number,"created_at"?: string,"door"?: string,"error_code"?: string | null,"finished_at"?: string | null,"id"?: never,"input_tokens"?: number,"model"?: string,"month"?: string,"output_tokens"?: number,"started_at"?: string,"status"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_runs_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"ai_usage": {
                  Row: {
                    "calls": number,"client_id": number,"cost_microcents": number,"created_at": string,"month": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "calls"?: number,"client_id": number,"cost_microcents"?: number,"created_at"?: string,"month": string,"updated_at"?: string
                  }
                  Update: {
                    "calls"?: number,"client_id"?: number,"cost_microcents"?: number,"created_at"?: string,"month"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_usage_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"app_errors": {
                  Row: {
                    "code": string | null,"count": number,"created_at": string,"digest": string | null,"fingerprint": string,"first_at": string,"id": number,"kind": string,"last_at": string,"name": string,"route": string,"source": string,"stack": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code"?: string | null,"count"?: number,"created_at"?: string,"digest"?: string | null,"fingerprint": string,"first_at"?: string,"id"?: never,"kind": string,"last_at"?: string,"name": string,"route": string,"source": string,"stack"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "code"?: string | null,"count"?: number,"created_at"?: string,"digest"?: string | null,"fingerprint"?: string,"first_at"?: string,"id"?: never,"kind"?: string,"last_at"?: string,"name"?: string,"route"?: string,"source"?: string,"stack"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"appointment_lists": {
                  Row: {
                    "calendars": (string)[],"client_id": number,"created_at": string,"days": number,"id": number,"name": string,"people": (string)[],"status": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "calendars"?: (string)[],"client_id": number,"created_at"?: string,"days"?: number,"id"?: never,"name": string,"people"?: (string)[],"status"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "calendars"?: (string)[],"client_id"?: number,"created_at"?: string,"days"?: number,"id"?: never,"name"?: string,"people"?: (string)[],"status"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "appointment_lists_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"appointment_series": {
                  Row: {
                    "anchor_local": string,"assigned_user_id": string | null,"booked_via": string,"calendar_id": number | null,"checked_at": string | null,"client_id": number,"contact_id": number,"created_at": string,"created_by": string | null,"every": number,"first_index": number,"freq": string,"id": number,"last_index": number | null,"location_text": string | null,"made_index": number,"max_count": number | null,"minutes": number,"month_by": string | null,"notes": string | null,"opportunity_id": number | null,"problem": string | null,"problem_at": string | null,"root_id": number | null,"service_id": number | null,"shift": string,"status": string,"taken": string,"timezone": string,"title": string,"until_on": string | null,"updated_at": string,"visitor_zone": string | null,"weekdays": (number)[] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "anchor_local": string,"assigned_user_id"?: string | null,"booked_via"?: string,"calendar_id"?: number | null,"checked_at"?: string | null,"client_id": number,"contact_id": number,"created_at"?: string,"created_by"?: string | null,"every": number,"first_index"?: number,"freq": string,"id"?: never,"last_index"?: number | null,"location_text"?: string | null,"made_index"?: number,"max_count"?: number | null,"minutes": number,"month_by"?: string | null,"notes"?: string | null,"opportunity_id"?: number | null,"problem"?: string | null,"problem_at"?: string | null,"root_id"?: number | null,"service_id"?: number | null,"shift"?: string,"status"?: string,"taken"?: string,"timezone": string,"title": string,"until_on"?: string | null,"updated_at"?: string,"visitor_zone"?: string | null,"weekdays"?: (number)[] | null
                  }
                  Update: {
                    "anchor_local"?: string,"assigned_user_id"?: string | null,"booked_via"?: string,"calendar_id"?: number | null,"checked_at"?: string | null,"client_id"?: number,"contact_id"?: number,"created_at"?: string,"created_by"?: string | null,"every"?: number,"first_index"?: number,"freq"?: string,"id"?: never,"last_index"?: number | null,"location_text"?: string | null,"made_index"?: number,"max_count"?: number | null,"minutes"?: number,"month_by"?: string | null,"notes"?: string | null,"opportunity_id"?: number | null,"problem"?: string | null,"problem_at"?: string | null,"root_id"?: number | null,"service_id"?: number | null,"shift"?: string,"status"?: string,"taken"?: string,"timezone"?: string,"title"?: string,"until_on"?: string | null,"updated_at"?: string,"visitor_zone"?: string | null,"weekdays"?: (number)[] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "appointment_series_client_id_calendar_id_fkey"
      columns: ["client_id","calendar_id"]
isOneToOne: false
      referencedRelation: "calendars"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "appointment_series_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "appointment_series_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "appointment_series_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "appointment_series_client_id_service_id_fkey"
      columns: ["client_id","service_id"]
isOneToOne: false
      referencedRelation: "services"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"appointment_statuses": {
                  Row: {
                    "archived_at": string | null,"client_id": number,"color": string | null,"created_at": string,"custom": boolean,"id": number,"key": string,"name": string,"sort": number,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"client_id": number,"color"?: string | null,"created_at"?: string,"custom": boolean,"id"?: never,"key": string,"name": string,"sort"?: number,"status": string,"updated_at"?: string
                  }
                  Update: {
                    "archived_at"?: string | null,"client_id"?: number,"color"?: string | null,"created_at"?: string,"custom"?: boolean,"id"?: never,"key"?: string,"name"?: string,"sort"?: number,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "appointment_statuses_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"appointments": {
                  Row: {
                    "assigned_user_id": string | null,"booked_via": string,"calendar_id": number | null,"cancel_reason": string | null,"cancelled_by_staff": boolean,"client_id": number,"contact_id": number,"created_at": string,"custom_status_id": number | null,"ends_at": string,"external_id": string | null,"google_event_id": string | null,"google_event_user": string | null,"google_sync": string | null,"google_sync_code": string | null,"google_synced_at": string | null,"id": number,"location_text": string | null,"meeting_url": string | null,"notes": string | null,"opportunity_id": number | null,"series_id": number | null,"series_index": number | null,"service_id": number | null,"source": string,"starts_at": string,"status": string,"timezone": string | null,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_user_id"?: string | null,"booked_via"?: string,"calendar_id"?: number | null,"cancel_reason"?: string | null,"cancelled_by_staff"?: boolean,"client_id": number,"contact_id": number,"created_at"?: string,"custom_status_id"?: number | null,"ends_at": string,"external_id"?: string | null,"google_event_id"?: string | null,"google_event_user"?: string | null,"google_sync"?: string | null,"google_sync_code"?: string | null,"google_synced_at"?: string | null,"id"?: never,"location_text"?: string | null,"meeting_url"?: string | null,"notes"?: string | null,"opportunity_id"?: number | null,"series_id"?: number | null,"series_index"?: number | null,"service_id"?: number | null,"source"?: string,"starts_at": string,"status"?: string,"timezone"?: string | null,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "assigned_user_id"?: string | null,"booked_via"?: string,"calendar_id"?: number | null,"cancel_reason"?: string | null,"cancelled_by_staff"?: boolean,"client_id"?: number,"contact_id"?: number,"created_at"?: string,"custom_status_id"?: number | null,"ends_at"?: string,"external_id"?: string | null,"google_event_id"?: string | null,"google_event_user"?: string | null,"google_sync"?: string | null,"google_sync_code"?: string | null,"google_synced_at"?: string | null,"id"?: never,"location_text"?: string | null,"meeting_url"?: string | null,"notes"?: string | null,"opportunity_id"?: number | null,"series_id"?: number | null,"series_index"?: number | null,"service_id"?: number | null,"source"?: string,"starts_at"?: string,"status"?: string,"timezone"?: string | null,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "appointments_calendar_fkey"
      columns: ["client_id","calendar_id"]
isOneToOne: false
      referencedRelation: "calendars"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "appointments_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "appointments_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "appointments_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "appointments_custom_status_fkey"
      columns: ["client_id","custom_status_id"]
isOneToOne: false
      referencedRelation: "appointment_statuses"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "appointments_series_fkey"
      columns: ["client_id","series_id"]
isOneToOne: false
      referencedRelation: "appointment_series"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "appointments_service_fkey"
      columns: ["client_id","service_id"]
isOneToOne: false
      referencedRelation: "services"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"audit_log": {
                  Row: {
                    "action": string,"actor_user_id": string | null,"after": Json | null,"agency_id": number,"before": Json | null,"client_id": number | null,"created_at": string,"id": number,"object_id": string | null,"object_type": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_user_id"?: string | null,"after"?: Json | null,"agency_id": number,"before"?: Json | null,"client_id"?: number | null,"created_at"?: string,"id"?: never,"object_id"?: string | null,"object_type"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "action"?: string,"actor_user_id"?: string | null,"after"?: Json | null,"agency_id"?: number,"before"?: Json | null,"client_id"?: number | null,"created_at"?: string,"id"?: never,"object_id"?: string | null,"object_type"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_log_agency_id_fkey"
      columns: ["agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"authorization_texts": {
                  Row: {
                    "body": string,"body_sha256": string,"client_id": number,"counsel_reviewed_on": string | null,"created_at": string,"id": number,"kind": string,"published_by": string | null,"title": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"body_sha256": string,"client_id": number,"counsel_reviewed_on"?: string | null,"created_at"?: string,"id"?: never,"kind": string,"published_by"?: string | null,"title": string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "body"?: string,"body_sha256"?: string,"client_id"?: number,"counsel_reviewed_on"?: string | null,"created_at"?: string,"id"?: never,"kind"?: string,"published_by"?: string | null,"title"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "authorization_texts_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"authorizations": {
                  Row: {
                    "captured_at": string,"client_id": number,"contact_id": number | null,"created_at": string,"id": number,"ip": string | null,"kind": string,"note": string | null,"opportunity_id": number | null,"recorded_by": string | null,"revokes_id": number | null,"scope": NonNullable<Json>,"status": string,"text_id": number | null,"text_sha256": string | null,"updated_at": string,"user_agent": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "captured_at"?: string,"client_id": number,"contact_id"?: number | null,"created_at"?: string,"id"?: never,"ip"?: string | null,"kind": string,"note"?: string | null,"opportunity_id"?: number | null,"recorded_by"?: string | null,"revokes_id"?: number | null,"scope"?: NonNullable<Json>,"status": string,"text_id"?: number | null,"text_sha256"?: string | null,"updated_at"?: string,"user_agent"?: string | null
                  }
                  Update: {
                    "captured_at"?: string,"client_id"?: number,"contact_id"?: number | null,"created_at"?: string,"id"?: never,"ip"?: string | null,"kind"?: string,"note"?: string | null,"opportunity_id"?: number | null,"recorded_by"?: string | null,"revokes_id"?: number | null,"scope"?: NonNullable<Json>,"status"?: string,"text_id"?: number | null,"text_sha256"?: string | null,"updated_at"?: string,"user_agent"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "authorizations_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "authorizations_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "authorizations_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "authorizations_client_id_revokes_id_fkey"
      columns: ["client_id","revokes_id"]
isOneToOne: true
      referencedRelation: "authorizations"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "authorizations_text_fkey"
      columns: ["client_id","text_id","kind","text_sha256"]
isOneToOne: false
      referencedRelation: "authorization_texts"
      referencedColumns: ["client_id","id","kind","body_sha256"]
    }
                  ]
                },"availability_overrides": {
                  Row: {
                    "client_id": number,"closed": boolean,"closes": string | null,"created_at": string,"ends_on": string,"every_2_weeks": boolean,"id": number,"label": string | null,"opens": string | null,"schedule_id": number,"starts_on": string,"updated_at": string,"weekday": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"closed"?: boolean,"closes"?: string | null,"created_at"?: string,"ends_on": string,"every_2_weeks"?: boolean,"id"?: never,"label"?: string | null,"opens"?: string | null,"schedule_id": number,"starts_on": string,"updated_at"?: string,"weekday"?: number | null
                  }
                  Update: {
                    "client_id"?: number,"closed"?: boolean,"closes"?: string | null,"created_at"?: string,"ends_on"?: string,"every_2_weeks"?: boolean,"id"?: never,"label"?: string | null,"opens"?: string | null,"schedule_id"?: number,"starts_on"?: string,"updated_at"?: string,"weekday"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "availability_overrides_client_id_schedule_id_fkey"
      columns: ["client_id","schedule_id"]
isOneToOne: false
      referencedRelation: "availability_schedules"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"availability_rules": {
                  Row: {
                    "client_id": number,"closes": string,"created_at": string,"id": number,"opens": string,"schedule_id": number,"updated_at": string,"weekday": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"closes": string,"created_at"?: string,"id"?: never,"opens": string,"schedule_id": number,"updated_at"?: string,"weekday": number
                  }
                  Update: {
                    "client_id"?: number,"closes"?: string,"created_at"?: string,"id"?: never,"opens"?: string,"schedule_id"?: number,"updated_at"?: string,"weekday"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "availability_rules_client_id_schedule_id_fkey"
      columns: ["client_id","schedule_id"]
isOneToOne: false
      referencedRelation: "availability_schedules"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"availability_schedules": {
                  Row: {
                    "client_id": number,"created_at": string,"id": number,"name": string,"owner_user_id": string | null,"timezone": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"id"?: never,"name": string,"owner_user_id"?: string | null,"timezone": string,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"id"?: never,"name"?: string,"owner_user_id"?: string | null,"timezone"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "availability_schedules_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"booking_payments": {
                  Row: {
                    "appointment_id": number,"balance_cents": number | null,"balance_invoice_id": number | null,"balance_invoiced_at": string | null,"client_id": number,"created_at": string,"deposit_cents": number,"held": boolean,"hold_until": string | null,"invoice_id": number | null,"link_off": boolean,"link_tries": number,"paid_at": string | null,"price_cents": number,"refund_code": string | null,"refund_reason": string | null,"refunded_at": string | null,"state": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "appointment_id": number,"balance_cents"?: never,"balance_invoice_id"?: number | null,"balance_invoiced_at"?: string | null,"client_id": number,"created_at"?: string,"deposit_cents": number,"held"?: boolean,"hold_until"?: string | null,"invoice_id"?: number | null,"link_off"?: boolean,"link_tries"?: number,"paid_at"?: string | null,"price_cents": number,"refund_code"?: string | null,"refund_reason"?: string | null,"refunded_at"?: string | null,"state"?: string,"updated_at"?: string
                  }
                  Update: {
                    "appointment_id"?: number,"balance_cents"?: never,"balance_invoice_id"?: number | null,"balance_invoiced_at"?: string | null,"client_id"?: number,"created_at"?: string,"deposit_cents"?: number,"held"?: boolean,"hold_until"?: string | null,"invoice_id"?: number | null,"link_off"?: boolean,"link_tries"?: number,"paid_at"?: string | null,"price_cents"?: number,"refund_code"?: string | null,"refund_reason"?: string | null,"refunded_at"?: string | null,"state"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "booking_payments_client_id_appointment_id_fkey"
      columns: ["client_id","appointment_id"]
isOneToOne: false
      referencedRelation: "appointments"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "booking_payments_client_id_balance_invoice_id_fkey"
      columns: ["client_id","balance_invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "booking_payments_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "booking_payments_client_id_invoice_id_fkey"
      columns: ["client_id","invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"broker_profiles": {
                  Row: {
                    "address": string | null,"client_id": number,"created_at": string,"dba": string | null,"email": string | null,"entity_type": string | null,"formed_on": string | null,"id": number,"insurance_carrier": string | null,"insurance_expires_on": string | null,"legal_name": string | null,"phone": string | null,"privacy_policy_url": string | null,"sales_staff": number | null,"states_served": (string)[] | null,"trade_references": Json | null,"updated_at": string,"website": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: string | null,"client_id": number,"created_at"?: string,"dba"?: string | null,"email"?: string | null,"entity_type"?: string | null,"formed_on"?: string | null,"id"?: never,"insurance_carrier"?: string | null,"insurance_expires_on"?: string | null,"legal_name"?: string | null,"phone"?: string | null,"privacy_policy_url"?: string | null,"sales_staff"?: number | null,"states_served"?: (string)[] | null,"trade_references"?: Json | null,"updated_at"?: string,"website"?: string | null
                  }
                  Update: {
                    "address"?: string | null,"client_id"?: number,"created_at"?: string,"dba"?: string | null,"email"?: string | null,"entity_type"?: string | null,"formed_on"?: string | null,"id"?: never,"insurance_carrier"?: string | null,"insurance_expires_on"?: string | null,"legal_name"?: string | null,"phone"?: string | null,"privacy_policy_url"?: string | null,"sales_staff"?: number | null,"states_served"?: (string)[] | null,"trade_references"?: Json | null,"updated_at"?: string,"website"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "broker_profiles_client_id_fkey"
      columns: ["client_id"]
isOneToOne: true
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"business_audit_checks": {
                  Row: {
                    "attempts": number,"audit_id": number,"check_key": string,"client_id": number,"cost_microcents": number,"created_at": string,"id": number,"locked_until": string | null,"reason_code": string | null,"result": NonNullable<Json>,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"audit_id": number,"check_key": string,"client_id": number,"cost_microcents"?: number,"created_at"?: string,"id"?: never,"locked_until"?: string | null,"reason_code"?: string | null,"result"?: NonNullable<Json>,"status": string,"updated_at"?: string
                  }
                  Update: {
                    "attempts"?: number,"audit_id"?: number,"check_key"?: string,"client_id"?: number,"cost_microcents"?: number,"created_at"?: string,"id"?: never,"locked_until"?: string | null,"reason_code"?: string | null,"result"?: NonNullable<Json>,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_audit_checks_client_id_audit_id_fkey"
      columns: ["client_id","audit_id"]
isOneToOne: false
      referencedRelation: "business_audits"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "business_audit_checks_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"business_audit_evidence": {
                  Row: {
                    "audit_id": number,"captured_at": string,"check_key": string,"client_id": number,"content_sha256": string | null,"created_at": string,"fields": (string)[] | null,"id": number,"kind": string,"note": string | null,"pages": (string)[] | null,"quote": string | null,"recorded_by": string | null,"storage_path": string | null,"updated_at": string,"url": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "audit_id": number,"captured_at": string,"check_key": string,"client_id": number,"content_sha256"?: string | null,"created_at"?: string,"fields"?: (string)[] | null,"id"?: never,"kind": string,"note"?: string | null,"pages"?: (string)[] | null,"quote"?: string | null,"recorded_by"?: string | null,"storage_path"?: string | null,"updated_at"?: string,"url"?: string | null
                  }
                  Update: {
                    "audit_id"?: number,"captured_at"?: string,"check_key"?: string,"client_id"?: number,"content_sha256"?: string | null,"created_at"?: string,"fields"?: (string)[] | null,"id"?: never,"kind"?: string,"note"?: string | null,"pages"?: (string)[] | null,"quote"?: string | null,"recorded_by"?: string | null,"storage_path"?: string | null,"updated_at"?: string,"url"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_audit_evidence_client_id_audit_id_fkey"
      columns: ["client_id","audit_id"]
isOneToOne: false
      referencedRelation: "business_audits"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "business_audit_evidence_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"business_audit_findings": {
                  Row: {
                    "audit_id": number,"check_key": string,"client_id": number,"company_id": number,"created_at": string,"dismissed_by": string | null,"dismissed_reason": string | null,"evidence_ids": (number)[],"id": number,"key": string,"kind": string,"measured_at": string,"met_by": string | null,"origin": string,"sentence": string,"severity": number,"status": string,"tool": Json | null,"updated_at": string,"values": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "audit_id": number,"check_key": string,"client_id": number,"company_id": number,"created_at"?: string,"dismissed_by"?: string | null,"dismissed_reason"?: string | null,"evidence_ids"?: (number)[],"id"?: never,"key": string,"kind": string,"measured_at": string,"met_by"?: string | null,"origin"?: string,"sentence": string,"severity": number,"status"?: string,"tool"?: Json | null,"updated_at"?: string,"values"?: NonNullable<Json>
                  }
                  Update: {
                    "audit_id"?: number,"check_key"?: string,"client_id"?: number,"company_id"?: number,"created_at"?: string,"dismissed_by"?: string | null,"dismissed_reason"?: string | null,"evidence_ids"?: (number)[],"id"?: never,"key"?: string,"kind"?: string,"measured_at"?: string,"met_by"?: string | null,"origin"?: string,"sentence"?: string,"severity"?: number,"status"?: string,"tool"?: Json | null,"updated_at"?: string,"values"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_audit_findings_client_id_audit_id_fkey"
      columns: ["client_id","audit_id"]
isOneToOne: false
      referencedRelation: "business_audits"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "business_audit_findings_client_id_company_id_fkey"
      columns: ["client_id","company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "business_audit_findings_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"business_audit_interviews": {
                  Row: {
                    "answers": NonNullable<Json>,"audit_id": number,"business_type": string | null,"client_id": number,"created_at": string,"finished_at": string | null,"how": string | null,"id": number,"not_health_at": string | null,"not_health_by": string | null,"owner_agreed_at": string | null,"owner_agreed_by": string | null,"status": string,"taken_by": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answers"?: NonNullable<Json>,"audit_id": number,"business_type"?: string | null,"client_id": number,"created_at"?: string,"finished_at"?: string | null,"how"?: string | null,"id"?: never,"not_health_at"?: string | null,"not_health_by"?: string | null,"owner_agreed_at"?: string | null,"owner_agreed_by"?: string | null,"status"?: string,"taken_by"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "answers"?: NonNullable<Json>,"audit_id"?: number,"business_type"?: string | null,"client_id"?: number,"created_at"?: string,"finished_at"?: string | null,"how"?: string | null,"id"?: never,"not_health_at"?: string | null,"not_health_by"?: string | null,"owner_agreed_at"?: string | null,"owner_agreed_by"?: string | null,"status"?: string,"taken_by"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_audit_interviews_client_id_audit_id_fkey"
      columns: ["client_id","audit_id"]
isOneToOne: true
      referencedRelation: "business_audits"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "business_audit_interviews_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"business_audit_observations": {
                  Row: {
                    "audit_id": number,"check_key": string,"client_id": number,"created_at": string,"evidence_id": number | null,"field": string,"id": number,"seen_at": string,"seen_by": string | null,"updated_at": string,"value": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "audit_id": number,"check_key": string,"client_id": number,"created_at"?: string,"evidence_id"?: number | null,"field": string,"id"?: never,"seen_at": string,"seen_by"?: string | null,"updated_at"?: string,"value": NonNullable<Json>
                  }
                  Update: {
                    "audit_id"?: number,"check_key"?: string,"client_id"?: number,"created_at"?: string,"evidence_id"?: number | null,"field"?: string,"id"?: never,"seen_at"?: string,"seen_by"?: string | null,"updated_at"?: string,"value"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_audit_observations_client_id_audit_id_fkey"
      columns: ["client_id","audit_id"]
isOneToOne: false
      referencedRelation: "business_audits"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "business_audit_observations_client_id_evidence_id_fkey"
      columns: ["client_id","evidence_id"]
isOneToOne: false
      referencedRelation: "business_audit_evidence"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "business_audit_observations_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"business_audit_optouts": {
                  Row: {
                    "agency_id": number,"created_at": string,"created_by": string | null,"domain": string,"id": number,"reason": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agency_id": number,"created_at"?: string,"created_by"?: string | null,"domain": string,"id"?: never,"reason"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "agency_id"?: number,"created_at"?: string,"created_by"?: string | null,"domain"?: string,"id"?: never,"reason"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_audit_optouts_agency_id_fkey"
      columns: ["agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"business_audit_tests": {
                  Row: {
                    "answer_seconds": number | null,"audit_id": number,"call_id": number | null,"channel": string,"checked_until": string | null,"client_id": number,"created_at": string,"evidence_id": number | null,"id": number,"note": string | null,"outcome": string,"outside_hours": boolean | null,"placed_at": string,"placed_by": string | null,"reply_at": string | null,"to_number": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answer_seconds"?: number | null,"audit_id": number,"call_id"?: number | null,"channel": string,"checked_until"?: string | null,"client_id": number,"created_at"?: string,"evidence_id"?: number | null,"id"?: never,"note"?: string | null,"outcome": string,"outside_hours"?: boolean | null,"placed_at": string,"placed_by"?: string | null,"reply_at"?: string | null,"to_number"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "answer_seconds"?: number | null,"audit_id"?: number,"call_id"?: number | null,"channel"?: string,"checked_until"?: string | null,"client_id"?: number,"created_at"?: string,"evidence_id"?: number | null,"id"?: never,"note"?: string | null,"outcome"?: string,"outside_hours"?: boolean | null,"placed_at"?: string,"placed_by"?: string | null,"reply_at"?: string | null,"to_number"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_audit_tests_call_fkey"
      columns: ["client_id","call_id"]
isOneToOne: false
      referencedRelation: "calls"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "business_audit_tests_client_id_audit_id_fkey"
      columns: ["client_id","audit_id"]
isOneToOne: false
      referencedRelation: "business_audits"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "business_audit_tests_client_id_evidence_id_fkey"
      columns: ["client_id","evidence_id"]
isOneToOne: false
      referencedRelation: "business_audit_evidence"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "business_audit_tests_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"business_audit_usage": {
                  Row: {
                    "agency_id": number,"calls": number,"created_at": string,"month": string,"sku": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agency_id": number,"calls"?: number,"created_at"?: string,"month": string,"sku": string,"updated_at"?: string
                  }
                  Update: {
                    "agency_id"?: number,"calls"?: number,"created_at"?: string,"month"?: string,"sku"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_audit_usage_agency_id_fkey"
      columns: ["agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"business_audits": {
                  Row: {
                    "city": string | null,"client_id": number,"company_id": number,"cost_microcents": number,"created_at": string,"id": number,"mode": string,"opportunity_id": number | null,"pack_key": string | null,"place_id": string | null,"reader": number,"reason_code": string | null,"report": Json | null,"requested_by": string | null,"reviewed_at": string | null,"reviewed_by": string | null,"started_at": string,"status": string,"tasks_optional": boolean,"updated_at": string,"url": string
                  }
                  ComputedFields: never
                  Insert: {
                    "city"?: string | null,"client_id": number,"company_id": number,"cost_microcents"?: number,"created_at"?: string,"id"?: never,"mode"?: string,"opportunity_id"?: number | null,"pack_key"?: string | null,"place_id"?: string | null,"reader"?: number,"reason_code"?: string | null,"report"?: Json | null,"requested_by"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"started_at"?: string,"status"?: string,"tasks_optional"?: boolean,"updated_at"?: string,"url": string
                  }
                  Update: {
                    "city"?: string | null,"client_id"?: number,"company_id"?: number,"cost_microcents"?: number,"created_at"?: string,"id"?: never,"mode"?: string,"opportunity_id"?: number | null,"pack_key"?: string | null,"place_id"?: string | null,"reader"?: number,"reason_code"?: string | null,"report"?: Json | null,"requested_by"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"started_at"?: string,"status"?: string,"tasks_optional"?: boolean,"updated_at"?: string,"url"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_audits_client_id_company_id_fkey"
      columns: ["client_id","company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "business_audits_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "business_audits_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"calendar_busy": {
                  Row: {
                    "busy": unknown,"client_id": number,"created_at": string,"fetched_at": string,"seen": boolean,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "busy"?: unknown,"client_id": number,"created_at"?: string,"fetched_at"?: string,"seen"?: boolean,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "busy"?: unknown,"client_id"?: number,"created_at"?: string,"fetched_at"?: string,"seen"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "calendar_busy_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"calendar_groups": {
                  Row: {
                    "active": boolean,"client_id": number,"created_at": string,"description": string | null,"id": number,"name": string,"slug": string,"sort": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"client_id": number,"created_at"?: string,"description"?: string | null,"id"?: never,"name": string,"slug": string,"sort"?: number,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"client_id"?: number,"created_at"?: string,"description"?: string | null,"id"?: never,"name"?: string,"slug"?: string,"sort"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "calendar_groups_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"calendar_members": {
                  Row: {
                    "calendar_id": number,"client_id": number,"created_at": string,"daily_max": number | null,"id": number,"joined_count_base": number,"priority": number,"schedule_id": number,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "calendar_id": number,"client_id": number,"created_at"?: string,"daily_max"?: number | null,"id"?: never,"joined_count_base"?: number,"priority"?: number,"schedule_id": number,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "calendar_id"?: number,"client_id"?: number,"created_at"?: string,"daily_max"?: number | null,"id"?: never,"joined_count_base"?: number,"priority"?: number,"schedule_id"?: number,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "calendar_members_client_id_calendar_id_fkey"
      columns: ["client_id","calendar_id"]
isOneToOne: false
      referencedRelation: "calendars"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "calendar_members_client_id_schedule_id_fkey"
      columns: ["client_id","schedule_id"]
isOneToOne: false
      referencedRelation: "availability_schedules"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"calendars": {
                  Row: {
                    "active": boolean,"allow_cancel": boolean,"allow_reschedule": boolean,"balance_invoice": boolean,"buffer_after_min": number,"buffer_before_min": number,"change_hours": number,"change_message": string | null,"client_id": number,"color": string,"confirm_new_bookers": boolean,"created_at": string,"daily_cap": number | null,"description": string | null,"duration_min": number,"group_id": number | null,"id": number,"location_kind": string,"location_text": string | null,"max_days_ahead": number,"min_notice_min": number,"name": string,"owner_user_id": string | null,"questions": (string)[],"repeat_booking": boolean,"rr_mode": string,"search_listed": boolean,"service_id": number | null,"slot_interval_min": number,"slug": string,"started_leads": boolean,"type": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"allow_cancel"?: boolean,"allow_reschedule"?: boolean,"balance_invoice"?: boolean,"buffer_after_min"?: number,"buffer_before_min"?: number,"change_hours"?: number,"change_message"?: string | null,"client_id": number,"color"?: string,"confirm_new_bookers"?: boolean,"created_at"?: string,"daily_cap"?: number | null,"description"?: string | null,"duration_min"?: number,"group_id"?: number | null,"id"?: never,"location_kind"?: string,"location_text"?: string | null,"max_days_ahead"?: number,"min_notice_min"?: number,"name": string,"owner_user_id"?: string | null,"questions"?: (string)[],"repeat_booking"?: boolean,"rr_mode"?: string,"search_listed"?: boolean,"service_id"?: number | null,"slot_interval_min"?: number,"slug": string,"started_leads"?: boolean,"type": string,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"allow_cancel"?: boolean,"allow_reschedule"?: boolean,"balance_invoice"?: boolean,"buffer_after_min"?: number,"buffer_before_min"?: number,"change_hours"?: number,"change_message"?: string | null,"client_id"?: number,"color"?: string,"confirm_new_bookers"?: boolean,"created_at"?: string,"daily_cap"?: number | null,"description"?: string | null,"duration_min"?: number,"group_id"?: number | null,"id"?: never,"location_kind"?: string,"location_text"?: string | null,"max_days_ahead"?: number,"min_notice_min"?: number,"name"?: string,"owner_user_id"?: string | null,"questions"?: (string)[],"repeat_booking"?: boolean,"rr_mode"?: string,"search_listed"?: boolean,"service_id"?: number | null,"slot_interval_min"?: number,"slug"?: string,"started_leads"?: boolean,"type"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "calendars_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "calendars_client_id_service_id_fkey"
      columns: ["client_id","service_id"]
isOneToOne: false
      referencedRelation: "services"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "calendars_group_fkey"
      columns: ["client_id","group_id"]
isOneToOne: false
      referencedRelation: "calendar_groups"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"call_transcripts": {
                  Row: {
                    "body": string | null,"call_id": number,"client_id": number,"created_at": string,"failure": string | null,"follow_up": boolean | null,"intent": string | null,"origin": string,"source_ref": string | null,"status": string,"summary": string | null,"summary_skip": string | null,"transcript_sid": string | null,"updated_at": string,"urgency": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "body"?: string | null,"call_id": number,"client_id": number,"created_at"?: string,"failure"?: string | null,"follow_up"?: boolean | null,"intent"?: string | null,"origin"?: string,"source_ref"?: string | null,"status"?: string,"summary"?: string | null,"summary_skip"?: string | null,"transcript_sid"?: string | null,"updated_at"?: string,"urgency"?: string | null
                  }
                  Update: {
                    "body"?: string | null,"call_id"?: number,"client_id"?: number,"created_at"?: string,"failure"?: string | null,"follow_up"?: boolean | null,"intent"?: string | null,"origin"?: string,"source_ref"?: string | null,"status"?: string,"summary"?: string | null,"summary_skip"?: string | null,"transcript_sid"?: string | null,"updated_at"?: string,"urgency"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "call_transcripts_client_id_call_id_fkey"
      columns: ["client_id","call_id"]
isOneToOne: false
      referencedRelation: "calls"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"calls": {
                  Row: {
                    "answered": boolean | null,"answered_by": string | null,"caller_verified": boolean,"client_id": number,"contact_id": number | null,"contact_new": boolean,"created_at": string,"direction": string,"duration_seconds": number | null,"handled_by": string | null,"id": number,"keyword": string | null,"landing_page": string | null,"out_key_sha256": string | null,"outcome": string | null,"outcome_at": string | null,"outcome_by": string | null,"phone_number_id": number | null,"placed_by": string | null,"provider": string,"provider_call_id": string,"purpose": string | null,"recording_hidden_at": string | null,"recording_ref": string | null,"recording_seconds": number | null,"source": string | null,"started_at": string | null,"status": string | null,"to_e164": string | null,"updated_at": string,"voicemail_ref": string | null,"voicemail_seconds": number | null,"way": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "answered"?: boolean | null,"answered_by"?: string | null,"caller_verified"?: boolean,"client_id": number,"contact_id"?: number | null,"contact_new"?: boolean,"created_at"?: string,"direction": string,"duration_seconds"?: number | null,"handled_by"?: string | null,"id"?: never,"keyword"?: string | null,"landing_page"?: string | null,"out_key_sha256"?: string | null,"outcome"?: string | null,"outcome_at"?: string | null,"outcome_by"?: string | null,"phone_number_id"?: number | null,"placed_by"?: string | null,"provider": string,"provider_call_id": string,"purpose"?: string | null,"recording_hidden_at"?: string | null,"recording_ref"?: string | null,"recording_seconds"?: number | null,"source"?: string | null,"started_at"?: string | null,"status"?: string | null,"to_e164"?: string | null,"updated_at"?: string,"voicemail_ref"?: string | null,"voicemail_seconds"?: number | null,"way"?: string | null
                  }
                  Update: {
                    "answered"?: boolean | null,"answered_by"?: string | null,"caller_verified"?: boolean,"client_id"?: number,"contact_id"?: number | null,"contact_new"?: boolean,"created_at"?: string,"direction"?: string,"duration_seconds"?: number | null,"handled_by"?: string | null,"id"?: never,"keyword"?: string | null,"landing_page"?: string | null,"out_key_sha256"?: string | null,"outcome"?: string | null,"outcome_at"?: string | null,"outcome_by"?: string | null,"phone_number_id"?: number | null,"placed_by"?: string | null,"provider"?: string,"provider_call_id"?: string,"purpose"?: string | null,"recording_hidden_at"?: string | null,"recording_ref"?: string | null,"recording_seconds"?: number | null,"source"?: string | null,"started_at"?: string | null,"status"?: string | null,"to_e164"?: string | null,"updated_at"?: string,"voicemail_ref"?: string | null,"voicemail_seconds"?: number | null,"way"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "calls_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "calls_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "calls_client_id_phone_number_id_fkey"
      columns: ["client_id","phone_number_id"]
isOneToOne: false
      referencedRelation: "phone_numbers"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"client_ai_jobs_off": {
                  Row: {
                    "client_id": number,"created_at": string,"job": string,"turned_off_at": string,"turned_off_by": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"job": string,"turned_off_at"?: string,"turned_off_by"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"job"?: string,"turned_off_at"?: string,"turned_off_by"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_ai_jobs_off_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"client_ai_off": {
                  Row: {
                    "client_id": number,"created_at": string,"turned_off_at": string,"turned_off_by": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"turned_off_at"?: string,"turned_off_by"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"turned_off_at"?: string,"turned_off_by"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_ai_off_client_id_fkey"
      columns: ["client_id"]
isOneToOne: true
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"client_ai_replies": {
                  Row: {
                    "auto_pilot": boolean,"auto_suggest": boolean,"client_id": number,"created_at": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auto_pilot"?: boolean,"auto_suggest"?: boolean,"client_id": number,"created_at"?: string,"updated_at"?: string
                  }
                  Update: {
                    "auto_pilot"?: boolean,"auto_suggest"?: boolean,"client_id"?: number,"created_at"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_ai_replies_client_id_fkey"
      columns: ["client_id"]
isOneToOne: true
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"client_assignments": {
                  Row: {
                    "agency_id": number,"client_id": number,"created_at": string,"id": number,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agency_id": number,"client_id": number,"created_at"?: string,"id"?: never,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "agency_id"?: number,"client_id"?: number,"created_at"?: string,"id"?: never,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_assignments_agency_id_client_id_fkey"
      columns: ["agency_id","client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["agency_id","id"]
    },{
      foreignKeyName: "client_assignments_agency_id_user_id_fkey"
      columns: ["agency_id","user_id"]
isOneToOne: false
      referencedRelation: "agency_members"
      referencedColumns: ["agency_id","user_id"]
    }
                  ]
                },"client_billing": {
                  Row: {
                    "ai_addon": string | null,"billing_contact_id": number | null,"billing_status": string,"client_id": number,"created_at": string,"monthly_fee_cents": number,"notes": string | null,"onboarding_opportunity_id": number | null,"setup_fee_cents": number,"started_on": string | null,"stripe_customer_id": string | null,"stripe_subscription_id": string | null,"term_ends_on": string | null,"term_months": number | null,"updated_at": string,"went_live_on": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_addon"?: string | null,"billing_contact_id"?: number | null,"billing_status"?: string,"client_id": number,"created_at"?: string,"monthly_fee_cents"?: number,"notes"?: string | null,"onboarding_opportunity_id"?: number | null,"setup_fee_cents"?: number,"started_on"?: string | null,"stripe_customer_id"?: string | null,"stripe_subscription_id"?: string | null,"term_ends_on"?: string | null,"term_months"?: number | null,"updated_at"?: string,"went_live_on"?: string | null
                  }
                  Update: {
                    "ai_addon"?: string | null,"billing_contact_id"?: number | null,"billing_status"?: string,"client_id"?: number,"created_at"?: string,"monthly_fee_cents"?: number,"notes"?: string | null,"onboarding_opportunity_id"?: number | null,"setup_fee_cents"?: number,"started_on"?: string | null,"stripe_customer_id"?: string | null,"stripe_subscription_id"?: string | null,"term_ends_on"?: string | null,"term_months"?: number | null,"updated_at"?: string,"went_live_on"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_billing_billing_contact_id_fkey"
      columns: ["billing_contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "client_billing_client_id_fkey"
      columns: ["client_id"]
isOneToOne: true
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "client_billing_onboarding_opportunity_id_fkey"
      columns: ["onboarding_opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["id"]
    }
                  ]
                },"client_business_hours": {
                  Row: {
                    "client_id": number,"closes": string,"created_at": string,"id": number,"opens": string,"updated_at": string,"weekday": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"closes": string,"created_at"?: string,"id"?: never,"opens": string,"updated_at"?: string,"weekday": number
                  }
                  Update: {
                    "client_id"?: number,"closes"?: string,"created_at"?: string,"id"?: never,"opens"?: string,"updated_at"?: string,"weekday"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_business_hours_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"client_closed_days": {
                  Row: {
                    "client_id": number,"created_at": string,"ends_on": string,"id": number,"label": string,"repeats_yearly": boolean,"starts_on": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"ends_on": string,"id"?: never,"label": string,"repeats_yearly"?: boolean,"starts_on": string,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"ends_on"?: string,"id"?: never,"label"?: string,"repeats_yearly"?: boolean,"starts_on"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_closed_days_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"client_fee_defaults": {
                  Row: {
                    "client_id": number,"created_at": string,"fee_bp": number,"id": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"fee_bp": number,"id"?: never,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"fee_bp"?: number,"id"?: never,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_fee_defaults_client_id_fkey"
      columns: ["client_id"]
isOneToOne: true
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"client_grants": {
                  Row: {
                    "client_id": number,"created_at": string,"created_by": string | null,"id": number,"kind": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"kind": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"kind"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_grants_assignment_fkey"
      columns: ["client_id","user_id"]
isOneToOne: false
      referencedRelation: "client_assignments"
      referencedColumns: ["client_id","user_id"]
    },{
      foreignKeyName: "client_grants_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"client_messages": {
                  Row: {
                    "approval": string,"approved_at": string | null,"approved_by": string | null,"assignee_user_id": string | null,"attempts": number,"client_id": number,"contact_id": number,"content_class": string,"created_at": string,"due_at": string,"fallback_title": string,"id": number,"item_keys": (string)[],"link_id": number | null,"locked_until": string | null,"message_id": number | null,"opportunity_id": number | null,"reason_code": string | null,"status": string,"task_id": number | null,"template": string,"updated_at": string,"values": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "approval"?: string,"approved_at"?: string | null,"approved_by"?: string | null,"assignee_user_id"?: string | null,"attempts"?: number,"client_id": number,"contact_id": number,"content_class": string,"created_at"?: string,"due_at": string,"fallback_title": string,"id"?: never,"item_keys"?: (string)[],"link_id"?: number | null,"locked_until"?: string | null,"message_id"?: number | null,"opportunity_id"?: number | null,"reason_code"?: string | null,"status"?: string,"task_id"?: number | null,"template": string,"updated_at"?: string,"values"?: NonNullable<Json>
                  }
                  Update: {
                    "approval"?: string,"approved_at"?: string | null,"approved_by"?: string | null,"assignee_user_id"?: string | null,"attempts"?: number,"client_id"?: number,"contact_id"?: number,"content_class"?: string,"created_at"?: string,"due_at"?: string,"fallback_title"?: string,"id"?: never,"item_keys"?: (string)[],"link_id"?: number | null,"locked_until"?: string | null,"message_id"?: number | null,"opportunity_id"?: number | null,"reason_code"?: string | null,"status"?: string,"task_id"?: number | null,"template"?: string,"updated_at"?: string,"values"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_messages_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "client_messages_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "client_messages_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "client_messages_link_fkey"
      columns: ["client_id","link_id"]
isOneToOne: false
      referencedRelation: "document_links"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"client_plans": {
                  Row: {
                    "addons": (string)[],"ai_tier": string | null,"client_id": number,"created_at": string,"internal": boolean,"plan_key": string | null,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "addons"?: (string)[],"ai_tier"?: string | null,"client_id": number,"created_at"?: string,"internal"?: boolean,"plan_key"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "addons"?: (string)[],"ai_tier"?: string | null,"client_id"?: number,"created_at"?: string,"internal"?: boolean,"plan_key"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_plans_client_id_fkey"
      columns: ["client_id"]
isOneToOne: true
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"clients": {
                  Row: {
                    "agency_id": number,"booking_slug": string,"booking_url": string | null,"calendar_default_id": number | null,"calendar_google_busy": boolean,"calendar_google_invite": boolean,"calendar_slot_interval_min": number,"calendar_timezone": string | null,"calendar_week_start": number,"created_at": string,"deleted_at": string | null,"deleted_from_status": string | null,"id": number,"kept_reason": string | null,"name": string,"pack_key": string | null,"pack_version": number | null,"review_url": string | null,"status": string,"tag_options": (string)[],"timezone": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agency_id": number,"booking_slug"?: string,"booking_url"?: string | null,"calendar_default_id"?: number | null,"calendar_google_busy"?: boolean,"calendar_google_invite"?: boolean,"calendar_slot_interval_min"?: number,"calendar_timezone"?: string | null,"calendar_week_start"?: number,"created_at"?: string,"deleted_at"?: string | null,"deleted_from_status"?: string | null,"id"?: never,"kept_reason"?: string | null,"name": string,"pack_key"?: string | null,"pack_version"?: number | null,"review_url"?: string | null,"status"?: string,"tag_options"?: (string)[],"timezone"?: string,"updated_at"?: string
                  }
                  Update: {
                    "agency_id"?: number,"booking_slug"?: string,"booking_url"?: string | null,"calendar_default_id"?: number | null,"calendar_google_busy"?: boolean,"calendar_google_invite"?: boolean,"calendar_slot_interval_min"?: number,"calendar_timezone"?: string | null,"calendar_week_start"?: number,"created_at"?: string,"deleted_at"?: string | null,"deleted_from_status"?: string | null,"id"?: never,"kept_reason"?: string | null,"name"?: string,"pack_key"?: string | null,"pack_version"?: number | null,"review_url"?: string | null,"status"?: string,"tag_options"?: (string)[],"timezone"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "clients_agency_id_fkey"
      columns: ["agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "clients_calendar_default_fkey"
      columns: ["id","calendar_default_id"]
isOneToOne: false
      referencedRelation: "calendars"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"commission_events": {
                  Row: {
                    "cents": number,"client_id": number,"commission_id": number,"created_at": string,"created_by": string | null,"id": number,"kind": string,"on_date": string,"reason": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cents": number,"client_id": number,"commission_id": number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"kind": string,"on_date": string,"reason"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "cents"?: number,"client_id"?: number,"commission_id"?: number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"kind"?: string,"on_date"?: string,"reason"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "commission_events_client_id_commission_id_fkey"
      columns: ["client_id","commission_id"]
isOneToOne: false
      referencedRelation: "commissions"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "commission_events_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"commission_lines": {
                  Row: {
                    "amount_cents": number,"approved_at": string | null,"approved_by": string | null,"client_id": number,"created_at": string,"id": number,"kind": string,"note": string | null,"opportunity_id": number | null,"partner_id": number,"payout_id": number | null,"referral_id": number | null,"rule_id": number | null,"status": string,"updated_at": string,"void_reason": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_cents": number,"approved_at"?: string | null,"approved_by"?: string | null,"client_id": number,"created_at"?: string,"id"?: never,"kind": string,"note"?: string | null,"opportunity_id"?: number | null,"partner_id": number,"payout_id"?: number | null,"referral_id"?: number | null,"rule_id"?: number | null,"status"?: string,"updated_at"?: string,"void_reason"?: string | null
                  }
                  Update: {
                    "amount_cents"?: number,"approved_at"?: string | null,"approved_by"?: string | null,"client_id"?: number,"created_at"?: string,"id"?: never,"kind"?: string,"note"?: string | null,"opportunity_id"?: number | null,"partner_id"?: number,"payout_id"?: number | null,"referral_id"?: number | null,"rule_id"?: number | null,"status"?: string,"updated_at"?: string,"void_reason"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "commission_lines_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "commission_lines_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "commission_lines_client_id_partner_id_fkey"
      columns: ["client_id","partner_id"]
isOneToOne: false
      referencedRelation: "partners"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "commission_lines_client_id_payout_id_fkey"
      columns: ["client_id","payout_id"]
isOneToOne: false
      referencedRelation: "payouts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "commission_lines_client_id_referral_id_fkey"
      columns: ["client_id","referral_id"]
isOneToOne: false
      referencedRelation: "referrals"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "commission_lines_client_id_rule_id_fkey"
      columns: ["client_id","rule_id"]
isOneToOne: false
      referencedRelation: "commission_rules"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"commission_rules": {
                  Row: {
                    "client_id": number,"created_at": string,"flat_cents": number | null,"id": number,"kind": string,"partner_id": number | null,"rate_bp": number | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"flat_cents"?: number | null,"id"?: never,"kind": string,"partner_id"?: number | null,"rate_bp"?: number | null,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"flat_cents"?: number | null,"id"?: never,"kind"?: string,"partner_id"?: number | null,"rate_bp"?: number | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "commission_rules_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "commission_rules_client_id_partner_id_fkey"
      columns: ["client_id","partner_id"]
isOneToOne: true
      referencedRelation: "partners"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"commissions": {
                  Row: {
                    "basis": string | null,"clawback_ends_on": string | null,"clawback_reason": string | null,"clawback_task_id": number | null,"clawed_back_cents": number | null,"clawed_back_on": string | null,"client_id": number,"created_at": string,"due_on": string | null,"expected_cents": number | null,"fee_reason": string | null,"id": number,"late_on": string | null,"late_task_id": number | null,"lender_id": number,"opportunity_id": number,"rate_bp": number | null,"received_cents": number | null,"received_on": string | null,"returned_cents": number | null,"returned_on": string | null,"rule_id": number | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "basis"?: string | null,"clawback_ends_on"?: string | null,"clawback_reason"?: string | null,"clawback_task_id"?: number | null,"clawed_back_cents"?: number | null,"clawed_back_on"?: string | null,"client_id": number,"created_at"?: string,"due_on"?: string | null,"expected_cents"?: number | null,"fee_reason"?: string | null,"id"?: never,"late_on"?: string | null,"late_task_id"?: number | null,"lender_id": number,"opportunity_id": number,"rate_bp"?: number | null,"received_cents"?: number | null,"received_on"?: string | null,"returned_cents"?: number | null,"returned_on"?: string | null,"rule_id"?: number | null,"updated_at"?: string
                  }
                  Update: {
                    "basis"?: string | null,"clawback_ends_on"?: string | null,"clawback_reason"?: string | null,"clawback_task_id"?: number | null,"clawed_back_cents"?: number | null,"clawed_back_on"?: string | null,"client_id"?: number,"created_at"?: string,"due_on"?: string | null,"expected_cents"?: number | null,"fee_reason"?: string | null,"id"?: never,"late_on"?: string | null,"late_task_id"?: number | null,"lender_id"?: number,"opportunity_id"?: number,"rate_bp"?: number | null,"received_cents"?: number | null,"received_on"?: string | null,"returned_cents"?: number | null,"returned_on"?: string | null,"rule_id"?: number | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "commissions_client_id_clawback_task_id_fkey"
      columns: ["client_id","clawback_task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "commissions_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "commissions_client_id_late_task_id_fkey"
      columns: ["client_id","late_task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "commissions_client_id_lender_id_fkey"
      columns: ["client_id","lender_id"]
isOneToOne: false
      referencedRelation: "lenders"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "commissions_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: true
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "commissions_client_id_rule_id_fkey"
      columns: ["client_id","rule_id"]
isOneToOne: false
      referencedRelation: "lender_commission_rules"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"companies": {
                  Row: {
                    "client_id": number,"created_at": string,"custom": NonNullable<Json>,"domain": string | null,"id": number,"name": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"custom"?: NonNullable<Json>,"domain"?: string | null,"id"?: never,"name": string,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"custom"?: NonNullable<Json>,"domain"?: string | null,"id"?: never,"name"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "companies_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"connect_invites": {
                  Row: {
                    "account_ref": string | null,"client_id": number,"created_at": string,"created_by": string | null,"expires_at": string,"id": number,"provider": string,"revoked_at": string | null,"scopes": (string)[],"token_sha256": string,"updated_at": string,"used_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "account_ref"?: string | null,"client_id": number,"created_at"?: string,"created_by"?: string | null,"expires_at": string,"id"?: never,"provider": string,"revoked_at"?: string | null,"scopes"?: (string)[],"token_sha256": string,"updated_at"?: string,"used_at"?: string | null
                  }
                  Update: {
                    "account_ref"?: string | null,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"expires_at"?: string,"id"?: never,"provider"?: string,"revoked_at"?: string | null,"scopes"?: (string)[],"token_sha256"?: string,"updated_at"?: string,"used_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "connect_invites_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"connections": {
                  Row: {
                    "account_ref": string | null,"client_id": number,"connected_by": string | null,"created_at": string,"hook_key": string | null,"id": number,"last_error_code": string | null,"next_poll_at": string | null,"poll_cursor": string | null,"poll_locked_until": string | null,"provider": string,"replies_off_at": string | null,"reply_domains": (string)[],"scopes": (string)[],"status": string,"updated_at": string,"vault_secret_name": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "account_ref"?: string | null,"client_id": number,"connected_by"?: string | null,"created_at"?: string,"hook_key"?: string | null,"id"?: never,"last_error_code"?: string | null,"next_poll_at"?: string | null,"poll_cursor"?: string | null,"poll_locked_until"?: string | null,"provider": string,"replies_off_at"?: string | null,"reply_domains"?: (string)[],"scopes"?: (string)[],"status"?: string,"updated_at"?: string,"vault_secret_name"?: string | null
                  }
                  Update: {
                    "account_ref"?: string | null,"client_id"?: number,"connected_by"?: string | null,"created_at"?: string,"hook_key"?: string | null,"id"?: never,"last_error_code"?: string | null,"next_poll_at"?: string | null,"poll_cursor"?: string | null,"poll_locked_until"?: string | null,"provider"?: string,"replies_off_at"?: string | null,"reply_domains"?: (string)[],"scopes"?: (string)[],"status"?: string,"updated_at"?: string,"vault_secret_name"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "connections_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"consents": {
                  Row: {
                    "captured_at": string,"channel": string,"client_id": number,"contact_id": number,"created_at": string,"evidence": string | null,"id": number,"purpose": string,"source": string | null,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "captured_at"?: string,"channel": string,"client_id": number,"contact_id": number,"created_at"?: string,"evidence"?: string | null,"id"?: never,"purpose": string,"source"?: string | null,"status": string,"updated_at"?: string
                  }
                  Update: {
                    "captured_at"?: string,"channel"?: string,"client_id"?: number,"contact_id"?: number,"created_at"?: string,"evidence"?: string | null,"id"?: never,"purpose"?: string,"source"?: string | null,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "consents_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "consents_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"contact_dnd": {
                  Row: {
                    "channel": string,"client_id": number,"contact_id": number,"created_at": string,"id": number,"set_at": string,"set_by": string | null,"source": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "channel": string,"client_id": number,"contact_id": number,"created_at"?: string,"id"?: never,"set_at"?: string,"set_by"?: string | null,"source": string,"updated_at"?: string
                  }
                  Update: {
                    "channel"?: string,"client_id"?: number,"contact_id"?: number,"created_at"?: string,"id"?: never,"set_at"?: string,"set_by"?: string | null,"source"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "contact_dnd_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "contact_dnd_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"contact_scores": {
                  Row: {
                    "client_id": number,"contact_id": number,"created_at": string,"id": number,"score": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"contact_id": number,"created_at"?: string,"id"?: never,"score"?: number,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"contact_id"?: number,"created_at"?: string,"id"?: never,"score"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "contact_scores_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: true
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "contact_scores_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"contacts": {
                  Row: {
                    "address_city": string | null,"address_state": string | null,"address_street": string | null,"address_zip": string | null,"client_id": number,"company_id": number | null,"created_at": string,"custom": NonNullable<Json>,"date_of_birth": string | null,"email": string | null,"email_key": string | null,"first_name": string | null,"id": number,"imported_at": string | null,"last_name": string | null,"location_id": number | null,"owner_user_id": string | null,"phone": string | null,"phone_changed_at": string | null,"source": string | null,"tags": (string)[],"timezone": string | null,"updated_at": string,"website": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "address_city"?: string | null,"address_state"?: string | null,"address_street"?: string | null,"address_zip"?: string | null,"client_id": number,"company_id"?: number | null,"created_at"?: string,"custom"?: NonNullable<Json>,"date_of_birth"?: string | null,"email"?: string | null,"email_key"?: never,"first_name"?: string | null,"id"?: never,"imported_at"?: string | null,"last_name"?: string | null,"location_id"?: number | null,"owner_user_id"?: string | null,"phone"?: string | null,"phone_changed_at"?: string | null,"source"?: string | null,"tags"?: (string)[],"timezone"?: string | null,"updated_at"?: string,"website"?: string | null
                  }
                  Update: {
                    "address_city"?: string | null,"address_state"?: string | null,"address_street"?: string | null,"address_zip"?: string | null,"client_id"?: number,"company_id"?: number | null,"created_at"?: string,"custom"?: NonNullable<Json>,"date_of_birth"?: string | null,"email"?: string | null,"email_key"?: never,"first_name"?: string | null,"id"?: never,"imported_at"?: string | null,"last_name"?: string | null,"location_id"?: number | null,"owner_user_id"?: string | null,"phone"?: string | null,"phone_changed_at"?: string | null,"source"?: string | null,"tags"?: (string)[],"timezone"?: string | null,"updated_at"?: string,"website"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "contacts_client_id_company_id_fkey"
      columns: ["client_id","company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "contacts_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "contacts_client_id_location_id_fkey"
      columns: ["client_id","location_id"]
isOneToOne: false
      referencedRelation: "locations"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"conversation_notes": {
                  Row: {
                    "author_user_id": string,"body": string,"client_id": number,"conversation_id": number,"created_at": string,"deleted_at": string | null,"edited_at": string | null,"id": number,"mentions": (string)[],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_user_id": string,"body": string,"client_id": number,"conversation_id": number,"created_at"?: string,"deleted_at"?: string | null,"edited_at"?: string | null,"id"?: never,"mentions"?: (string)[],"updated_at"?: string
                  }
                  Update: {
                    "author_user_id"?: string,"body"?: string,"client_id"?: number,"conversation_id"?: number,"created_at"?: string,"deleted_at"?: string | null,"edited_at"?: string | null,"id"?: never,"mentions"?: (string)[],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversation_notes_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "conversation_notes_conversation_id_fkey"
      columns: ["conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id"]
    }
                  ]
                },"conversation_stars": {
                  Row: {
                    "conversation_id": number,"created_at": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "conversation_id": number,"created_at"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "conversation_id"?: number,"created_at"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversation_stars_conversation_id_fkey"
      columns: ["conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id"]
    }
                  ]
                },"conversation_suggestions": {
                  Row: {
                    "body": string,"client_id": number,"conversation_id": number,"created_at": string,"held_reason": string | null,"nonce": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"client_id": number,"conversation_id": number,"created_at"?: string,"held_reason"?: string | null,"nonce": string,"updated_at"?: string
                  }
                  Update: {
                    "body"?: string,"client_id"?: number,"conversation_id"?: number,"created_at"?: string,"held_reason"?: string | null,"nonce"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversation_suggestions_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "conversation_suggestions_conversation_id_fkey"
      columns: ["conversation_id"]
isOneToOne: true
      referencedRelation: "conversations"
      referencedColumns: ["id"]
    }
                  ]
                },"conversations": {
                  Row: {
                    "ai_pause": string | null,"ai_paused_at": string | null,"amounts_kept": boolean,"archived_at": string | null,"client_id": number,"contact_id": number,"created_at": string,"id": number,"inbound_seq": number,"last_at": string,"last_channel": string,"last_direction": string,"last_inbound_at": string | null,"preview": string,"unread": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_pause"?: string | null,"ai_paused_at"?: string | null,"amounts_kept"?: boolean,"archived_at"?: string | null,"client_id": number,"contact_id": number,"created_at"?: string,"id"?: never,"inbound_seq"?: number,"last_at": string,"last_channel": string,"last_direction": string,"last_inbound_at"?: string | null,"preview"?: string,"unread"?: number,"updated_at"?: string
                  }
                  Update: {
                    "ai_pause"?: string | null,"ai_paused_at"?: string | null,"amounts_kept"?: boolean,"archived_at"?: string | null,"client_id"?: number,"contact_id"?: number,"created_at"?: string,"id"?: never,"inbound_seq"?: number,"last_at"?: string,"last_channel"?: string,"last_direction"?: string,"last_inbound_at"?: string | null,"preview"?: string,"unread"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversations_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: true
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "conversations_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"coupon_redemptions": {
                  Row: {
                    "client_id": number,"contact_id": number | null,"coupon_id": number,"created_at": string,"id": number,"invoice_id": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"contact_id"?: number | null,"coupon_id": number,"created_at"?: string,"id"?: never,"invoice_id": number,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"contact_id"?: number | null,"coupon_id"?: number,"created_at"?: string,"id"?: never,"invoice_id"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "coupon_redemptions_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "coupon_redemptions_client_id_coupon_id_fkey"
      columns: ["client_id","coupon_id"]
isOneToOne: false
      referencedRelation: "coupons"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "coupon_redemptions_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "coupon_redemptions_client_id_invoice_id_fkey"
      columns: ["client_id","invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"coupons": {
                  Row: {
                    "active": boolean,"client_id": number,"code": string,"created_at": string,"duration": string,"duration_months": number | null,"ends_on": string | null,"id": number,"kind": string,"limit_per_contact": number | null,"max_redemptions": number | null,"starts_on": string | null,"updated_at": string,"value": number
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"client_id": number,"code": string,"created_at"?: string,"duration"?: string,"duration_months"?: number | null,"ends_on"?: string | null,"id"?: never,"kind": string,"limit_per_contact"?: number | null,"max_redemptions"?: number | null,"starts_on"?: string | null,"updated_at"?: string,"value": number
                  }
                  Update: {
                    "active"?: boolean,"client_id"?: number,"code"?: string,"created_at"?: string,"duration"?: string,"duration_months"?: number | null,"ends_on"?: string | null,"id"?: never,"kind"?: string,"limit_per_contact"?: number | null,"max_redemptions"?: number | null,"starts_on"?: string | null,"updated_at"?: string,"value"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "coupons_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"deal_fees": {
                  Row: {
                    "amount_cents": number | null,"authorization_id": number | null,"base_cents": number,"basis": string,"client_id": number,"created_at": string,"created_by": string | null,"due_on": string | null,"fixed_cents": number | null,"id": number,"invoice_id": number | null,"invoice_ref": string | null,"invoiced_on": string | null,"late_fee_cents": number,"late_stops_on": string | null,"opportunity_id": number,"paid_cents": number | null,"paid_on": string | null,"rate_bp": number | null,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_cents"?: never,"authorization_id"?: number | null,"base_cents": number,"basis"?: string,"client_id": number,"created_at"?: string,"created_by"?: string | null,"due_on"?: string | null,"fixed_cents"?: number | null,"id"?: never,"invoice_id"?: number | null,"invoice_ref"?: string | null,"invoiced_on"?: string | null,"late_fee_cents"?: number,"late_stops_on"?: string | null,"opportunity_id": number,"paid_cents"?: number | null,"paid_on"?: string | null,"rate_bp"?: number | null,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "amount_cents"?: never,"authorization_id"?: number | null,"base_cents"?: number,"basis"?: string,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"due_on"?: string | null,"fixed_cents"?: number | null,"id"?: never,"invoice_id"?: number | null,"invoice_ref"?: string | null,"invoiced_on"?: string | null,"late_fee_cents"?: number,"late_stops_on"?: string | null,"opportunity_id"?: number,"paid_cents"?: number | null,"paid_on"?: string | null,"rate_bp"?: number | null,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "deal_fees_authorization_fkey"
      columns: ["client_id","authorization_id"]
isOneToOne: false
      referencedRelation: "authorizations"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "deal_fees_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "deal_fees_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: true
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "deal_fees_invoice_fkey"
      columns: ["client_id","invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"demo_prospects": {
                  Row: {
                    "agency_id": number,"area": string | null,"business_name": string,"business_phone": string | null,"client_id": number,"created_at": string,"created_by": string | null,"fee_cents": number | null,"fee_label": string | null,"id": number,"live": boolean,"on_call_phone": string | null,"timezone": string,"trade": string,"updated_at": string,"urgent_words": (string)[],"website": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "agency_id": number,"area"?: string | null,"business_name": string,"business_phone"?: string | null,"client_id": number,"created_at"?: string,"created_by"?: string | null,"fee_cents"?: number | null,"fee_label"?: string | null,"id"?: never,"live"?: boolean,"on_call_phone"?: string | null,"timezone"?: string,"trade": string,"updated_at"?: string,"urgent_words"?: (string)[],"website"?: string | null
                  }
                  Update: {
                    "agency_id"?: number,"area"?: string | null,"business_name"?: string,"business_phone"?: string | null,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"fee_cents"?: number | null,"fee_label"?: string | null,"id"?: never,"live"?: boolean,"on_call_phone"?: string | null,"timezone"?: string,"trade"?: string,"updated_at"?: string,"urgent_words"?: (string)[],"website"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "demo_prospects_agency_id_fkey"
      columns: ["agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "demo_prospects_client_id_fkey"
      columns: ["client_id"]
isOneToOne: true
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"document_links": {
                  Row: {
                    "client_id": number,"contact_id": number,"created_at": string,"created_by": string | null,"expires_at": string,"id": number,"issued_at": string | null,"opportunity_id": number | null,"reminder_task_id": number | null,"revoked_at": string | null,"source": string,"token_hash": string,"updated_at": string,"uploads": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"contact_id": number,"created_at"?: string,"created_by"?: string | null,"expires_at": string,"id"?: never,"issued_at"?: string | null,"opportunity_id"?: number | null,"reminder_task_id"?: number | null,"revoked_at"?: string | null,"source"?: string,"token_hash": string,"updated_at"?: string,"uploads"?: number
                  }
                  Update: {
                    "client_id"?: number,"contact_id"?: number,"created_at"?: string,"created_by"?: string | null,"expires_at"?: string,"id"?: never,"issued_at"?: string | null,"opportunity_id"?: number | null,"reminder_task_id"?: number | null,"revoked_at"?: string | null,"source"?: string,"token_hash"?: string,"updated_at"?: string,"uploads"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "document_links_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "document_links_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "document_links_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "document_links_reminder_task_fkey"
      columns: ["client_id","reminder_task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"document_requests": {
                  Row: {
                    "authorization_id": number | null,"authorization_kind": string | null,"class": string | null,"client_id": number,"created_at": string,"id": number,"item_key": string | null,"kind": string,"link_id": number,"offer_id": number | null,"position": number,"reason": string | null,"received_at": string | null,"scope": NonNullable<Json>,"status": string,"stip_id": number | null,"text_id": number | null,"title": string | null,"updated_at": string,"vault_document_id": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "authorization_id"?: number | null,"authorization_kind"?: string | null,"class"?: string | null,"client_id": number,"created_at"?: string,"id"?: never,"item_key"?: string | null,"kind": string,"link_id": number,"offer_id"?: number | null,"position": number,"reason"?: string | null,"received_at"?: string | null,"scope"?: NonNullable<Json>,"status"?: string,"stip_id"?: number | null,"text_id"?: number | null,"title"?: string | null,"updated_at"?: string,"vault_document_id"?: number | null
                  }
                  Update: {
                    "authorization_id"?: number | null,"authorization_kind"?: string | null,"class"?: string | null,"client_id"?: number,"created_at"?: string,"id"?: never,"item_key"?: string | null,"kind"?: string,"link_id"?: number,"offer_id"?: number | null,"position"?: number,"reason"?: string | null,"received_at"?: string | null,"scope"?: NonNullable<Json>,"status"?: string,"stip_id"?: number | null,"text_id"?: number | null,"title"?: string | null,"updated_at"?: string,"vault_document_id"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "document_requests_client_id_authorization_id_fkey"
      columns: ["client_id","authorization_id"]
isOneToOne: false
      referencedRelation: "authorizations"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "document_requests_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "document_requests_client_id_link_id_fkey"
      columns: ["client_id","link_id"]
isOneToOne: false
      referencedRelation: "document_links"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "document_requests_client_id_text_id_fkey"
      columns: ["client_id","text_id"]
isOneToOne: false
      referencedRelation: "authorization_texts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "document_requests_client_id_vault_document_id_fkey"
      columns: ["client_id","vault_document_id"]
isOneToOne: false
      referencedRelation: "vault_documents"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "document_requests_offer_fkey"
      columns: ["client_id","offer_id"]
isOneToOne: false
      referencedRelation: "offers"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "document_requests_stip_fkey"
      columns: ["client_id","stip_id"]
isOneToOne: false
      referencedRelation: "submission_stips"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"enrollment_events": {
                  Row: {
                    "actor_user_id": string | null,"client_id": number,"created_at": string,"detail": NonNullable<Json>,"enrollment_id": number | null,"id": number,"kind": string,"node_id": string | null,"reason_code": string | null,"test": boolean,"updated_at": string,"version": number | null,"workflow_id": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_user_id"?: string | null,"client_id": number,"created_at"?: string,"detail"?: NonNullable<Json>,"enrollment_id"?: number | null,"id"?: never,"kind": string,"node_id"?: string | null,"reason_code"?: string | null,"test"?: boolean,"updated_at"?: string,"version"?: number | null,"workflow_id"?: number | null
                  }
                  Update: {
                    "actor_user_id"?: string | null,"client_id"?: number,"created_at"?: string,"detail"?: NonNullable<Json>,"enrollment_id"?: number | null,"id"?: never,"kind"?: string,"node_id"?: string | null,"reason_code"?: string | null,"test"?: boolean,"updated_at"?: string,"version"?: number | null,"workflow_id"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "enrollment_events_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"enrollment_jobs": {
                  Row: {
                    "batch_size": number | null,"cancelled_at": string | null,"cancelled_contacts": number,"client_id": number,"created_at": string,"created_by": string | null,"every_minutes": number | null,"id": number,"selection_label": string,"start_at": string,"total": number,"updated_at": string,"workflow_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_size"?: number | null,"cancelled_at"?: string | null,"cancelled_contacts"?: number,"client_id": number,"created_at"?: string,"created_by"?: string | null,"every_minutes"?: number | null,"id"?: never,"selection_label": string,"start_at": string,"total": number,"updated_at"?: string,"workflow_id": number
                  }
                  Update: {
                    "batch_size"?: number | null,"cancelled_at"?: string | null,"cancelled_contacts"?: number,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"every_minutes"?: number | null,"id"?: never,"selection_label"?: string,"start_at"?: string,"total"?: number,"updated_at"?: string,"workflow_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "enrollment_jobs_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "enrollment_jobs_client_id_workflow_id_fkey"
      columns: ["client_id","workflow_id"]
isOneToOne: false
      referencedRelation: "workflows"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"enrollments": {
                  Row: {
                    "attempt": number,"caused_by_event_id": number | null,"client_id": number,"contact_id": number | null,"created_at": string,"ended_at": string | null,"error_code": string | null,"expired_leases": number,"first_failed_at": string | null,"from_call": boolean,"goto_counts": NonNullable<Json>,"id": number,"job_id": number | null,"locked_until": string | null,"next_run_at": string | null,"node_id": string | null,"pause_pending": string | null,"reentry_pending": boolean,"reentry_trigger_id": string | null,"reentry_vars": Json | null,"started_at": string,"started_by": string | null,"status": string,"subject_id": number,"subject_type": string,"test": boolean,"trigger_id": string | null,"updated_at": string,"vars": NonNullable<Json>,"version_id": number | null,"visit_no": number,"wait": NonNullable<Json>,"workflow_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt"?: number,"caused_by_event_id"?: number | null,"client_id": number,"contact_id"?: number | null,"created_at"?: string,"ended_at"?: string | null,"error_code"?: string | null,"expired_leases"?: number,"first_failed_at"?: string | null,"from_call"?: boolean,"goto_counts"?: NonNullable<Json>,"id"?: never,"job_id"?: number | null,"locked_until"?: string | null,"next_run_at"?: string | null,"node_id"?: string | null,"pause_pending"?: string | null,"reentry_pending"?: boolean,"reentry_trigger_id"?: string | null,"reentry_vars"?: Json | null,"started_at"?: string,"started_by"?: string | null,"status"?: string,"subject_id": number,"subject_type": string,"test"?: boolean,"trigger_id"?: string | null,"updated_at"?: string,"vars"?: NonNullable<Json>,"version_id"?: number | null,"visit_no"?: number,"wait"?: NonNullable<Json>,"workflow_id": number
                  }
                  Update: {
                    "attempt"?: number,"caused_by_event_id"?: number | null,"client_id"?: number,"contact_id"?: number | null,"created_at"?: string,"ended_at"?: string | null,"error_code"?: string | null,"expired_leases"?: number,"first_failed_at"?: string | null,"from_call"?: boolean,"goto_counts"?: NonNullable<Json>,"id"?: never,"job_id"?: number | null,"locked_until"?: string | null,"next_run_at"?: string | null,"node_id"?: string | null,"pause_pending"?: string | null,"reentry_pending"?: boolean,"reentry_trigger_id"?: string | null,"reentry_vars"?: Json | null,"started_at"?: string,"started_by"?: string | null,"status"?: string,"subject_id"?: number,"subject_type"?: string,"test"?: boolean,"trigger_id"?: string | null,"updated_at"?: string,"vars"?: NonNullable<Json>,"version_id"?: number | null,"visit_no"?: number,"wait"?: NonNullable<Json>,"workflow_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "enrollments_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "enrollments_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "enrollments_client_id_version_id_fkey"
      columns: ["client_id","version_id"]
isOneToOne: false
      referencedRelation: "workflow_versions"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "enrollments_client_id_workflow_id_fkey"
      columns: ["client_id","workflow_id"]
isOneToOne: false
      referencedRelation: "workflows"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"field_definitions": {
                  Row: {
                    "client_id": number,"created_at": string,"id": number,"key": string,"label": string,"object": string,"options": Json | null,"position": number,"required": boolean,"type": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"id"?: never,"key": string,"label": string,"object": string,"options"?: Json | null,"position"?: number,"required"?: boolean,"type": string,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"id"?: never,"key"?: string,"label"?: string,"object"?: string,"options"?: Json | null,"position"?: number,"required"?: boolean,"type"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "field_definitions_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"funding_advances": {
                  Row: {
                    "as_of": string,"balance_cents": number | null,"client_id": number,"created_at": string,"created_by": string | null,"id": number,"lender_id": number | null,"lender_name": string,"opportunity_id": number,"original_cents": number | null,"paid_off_offer_id": number | null,"payback_cents": number | null,"payment_cents": number | null,"payment_every": string | null,"source": string,"status": string,"terms_text": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "as_of": string,"balance_cents"?: number | null,"client_id": number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"lender_id"?: number | null,"lender_name": string,"opportunity_id": number,"original_cents"?: number | null,"paid_off_offer_id"?: number | null,"payback_cents"?: number | null,"payment_cents"?: number | null,"payment_every"?: string | null,"source": string,"status"?: string,"terms_text"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "as_of"?: string,"balance_cents"?: number | null,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"lender_id"?: number | null,"lender_name"?: string,"opportunity_id"?: number,"original_cents"?: number | null,"paid_off_offer_id"?: number | null,"payback_cents"?: number | null,"payment_cents"?: number | null,"payment_every"?: string | null,"source"?: string,"status"?: string,"terms_text"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "funding_advances_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "funding_advances_client_id_lender_id_fkey"
      columns: ["client_id","lender_id"]
isOneToOne: false
      referencedRelation: "lenders"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "funding_advances_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "funding_advances_paid_off_offer_fkey"
      columns: ["client_id","opportunity_id","paid_off_offer_id"]
isOneToOne: false
      referencedRelation: "offers"
      referencedColumns: ["client_id","opportunity_id","id"]
    }
                  ]
                },"funding_watches": {
                  Row: {
                    "cancelled_on": string | null,"client_id": number,"created_at": string,"end_task_id": number | null,"ends_on": string,"fee_id": number | null,"grant_id": number | null,"id": number,"mid_done_on": string | null,"mid_task_id": number | null,"opportunity_id": number,"outcome": string | null,"outcome_lender_id": number | null,"outcome_on": string | null,"starts_on": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cancelled_on"?: string | null,"client_id": number,"created_at"?: string,"end_task_id"?: number | null,"ends_on": string,"fee_id"?: number | null,"grant_id"?: number | null,"id"?: never,"mid_done_on"?: string | null,"mid_task_id"?: number | null,"opportunity_id": number,"outcome"?: string | null,"outcome_lender_id"?: number | null,"outcome_on"?: string | null,"starts_on": string,"updated_at"?: string
                  }
                  Update: {
                    "cancelled_on"?: string | null,"client_id"?: number,"created_at"?: string,"end_task_id"?: number | null,"ends_on"?: string,"fee_id"?: number | null,"grant_id"?: number | null,"id"?: never,"mid_done_on"?: string | null,"mid_task_id"?: number | null,"opportunity_id"?: number,"outcome"?: string | null,"outcome_lender_id"?: number | null,"outcome_on"?: string | null,"starts_on"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "funding_watches_client_id_end_task_id_fkey"
      columns: ["client_id","end_task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "funding_watches_client_id_fee_id_fkey"
      columns: ["client_id","fee_id"]
isOneToOne: false
      referencedRelation: "deal_fees"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "funding_watches_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "funding_watches_client_id_grant_id_fkey"
      columns: ["client_id","grant_id"]
isOneToOne: false
      referencedRelation: "authorizations"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "funding_watches_client_id_mid_task_id_fkey"
      columns: ["client_id","mid_task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "funding_watches_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "funding_watches_client_id_outcome_lender_id_fkey"
      columns: ["client_id","outcome_lender_id"]
isOneToOne: false
      referencedRelation: "lenders"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"ghl_connections": {
                  Row: {
                    "auth_type": string,"client_id": number,"created_at": string,"ghl_location_id": string,"id": number,"last_checked_at": string | null,"requests_day": string | null,"requests_today": number,"status": string,"updated_at": string,"vault_secret_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "auth_type"?: string,"client_id": number,"created_at"?: string,"ghl_location_id": string,"id"?: never,"last_checked_at"?: string | null,"requests_day"?: string | null,"requests_today"?: number,"status"?: string,"updated_at"?: string,"vault_secret_id"?: string | null
                  }
                  Update: {
                    "auth_type"?: string,"client_id"?: number,"created_at"?: string,"ghl_location_id"?: string,"id"?: never,"last_checked_at"?: string | null,"requests_day"?: string | null,"requests_today"?: number,"status"?: string,"updated_at"?: string,"vault_secret_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "ghl_connections_client_id_fkey"
      columns: ["client_id"]
isOneToOne: true
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_ai_runs": {
                  Row: {
                    "client_id": number,"cost_microcents": number,"created_at": string,"document_id": number,"error_code": string | null,"facts": number | null,"id": number,"input_tokens": number,"model": string | null,"outcome": string,"output_tokens": number,"unsupported": number,"updated_at": string,"withheld": number,"workflow": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"cost_microcents"?: number,"created_at"?: string,"document_id": number,"error_code"?: string | null,"facts"?: number | null,"id"?: never,"input_tokens"?: number,"model"?: string | null,"outcome": string,"output_tokens"?: number,"unsupported"?: number,"updated_at"?: string,"withheld"?: number,"workflow"?: string,"workspace_id": number
                  }
                  Update: {
                    "client_id"?: number,"cost_microcents"?: number,"created_at"?: string,"document_id"?: number,"error_code"?: string | null,"facts"?: number | null,"id"?: never,"input_tokens"?: number,"model"?: string | null,"outcome"?: string,"output_tokens"?: number,"unsupported"?: number,"updated_at"?: string,"withheld"?: number,"workflow"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_ai_runs_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_ai_runs_workspace_id_document_id_fkey"
      columns: ["workspace_id","document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","vault_document_id"]
    }
                  ]
                },"grant_ai_use_rules": {
                  Row: {
                    "approved_at": string | null,"approved_by": string | null,"attested": boolean,"created_at": string,"disclosure_text": string | null,"funder_id": number | null,"id": number,"item_id": number,"opportunity_id": number | null,"owner_agency_id": number | null,"quote": string | null,"recorded_at": string,"recorded_by": string | null,"rule": string,"section_id": number | null,"source_changed_at": string | null,"source_changed_reason": string | null,"source_url": string,"superseded_at": string | null,"superseded_by": number | null,"superseded_note": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"attested"?: boolean,"created_at"?: string,"disclosure_text"?: string | null,"funder_id"?: number | null,"id"?: never,"item_id": number,"opportunity_id"?: number | null,"owner_agency_id"?: number | null,"quote"?: string | null,"recorded_at"?: string,"recorded_by"?: string | null,"rule": string,"section_id"?: number | null,"source_changed_at"?: string | null,"source_changed_reason"?: string | null,"source_url": string,"superseded_at"?: string | null,"superseded_by"?: number | null,"superseded_note"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"attested"?: boolean,"created_at"?: string,"disclosure_text"?: string | null,"funder_id"?: number | null,"id"?: never,"item_id"?: number,"opportunity_id"?: number | null,"owner_agency_id"?: number | null,"quote"?: string | null,"recorded_at"?: string,"recorded_by"?: string | null,"rule"?: string,"section_id"?: number | null,"source_changed_at"?: string | null,"source_changed_reason"?: string | null,"source_url"?: string,"superseded_at"?: string | null,"superseded_by"?: number | null,"superseded_note"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_ai_use_rules_funder_id_fkey"
      columns: ["funder_id"]
isOneToOne: false
      referencedRelation: "grant_funders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_ai_use_rules_item_id_fkey"
      columns: ["item_id"]
isOneToOne: false
      referencedRelation: "grant_knowledge_items"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_ai_use_rules_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_ai_use_rules_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_ai_use_rules_section_id_fkey"
      columns: ["section_id"]
isOneToOne: false
      referencedRelation: "grant_knowledge_sections"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_ai_use_rules_superseded_by_fkey"
      columns: ["superseded_by"]
isOneToOne: false
      referencedRelation: "grant_ai_use_rules"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_application_events": {
                  Row: {
                    "actor": string | null,"application_id": number,"at": string,"client_id": number,"created_at": string,"from_stage": string | null,"id": number,"note": string | null,"to_stage": string,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "actor"?: string | null,"application_id": number,"at"?: string,"client_id": number,"created_at"?: string,"from_stage"?: string | null,"id"?: never,"note"?: string | null,"to_stage": string,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "actor"?: string | null,"application_id"?: number,"at"?: string,"client_id"?: number,"created_at"?: string,"from_stage"?: string | null,"id"?: never,"note"?: string | null,"to_stage"?: string,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_application_events_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_application_events_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_application_versions": {
                  Row: {
                    "application_id": number,"byte_size": number | null,"client_id": number,"created_at": string,"created_by": string | null,"export_ref": number | null,"file_name": string,"fingerprint": string | null,"grant_document_id": number,"id": number,"internal_approved_at": string | null,"internal_approved_by": string | null,"internal_note": string | null,"source": string,"status": string,"test_data": boolean,"updated_at": string,"version_no": number,"withdrawn_at": string | null,"withdrawn_by": string | null,"withdrawn_note": string | null,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": number,"byte_size"?: number | null,"client_id": number,"created_at"?: string,"created_by"?: string | null,"export_ref"?: number | null,"file_name": string,"fingerprint"?: string | null,"grant_document_id": number,"id"?: never,"internal_approved_at"?: string | null,"internal_approved_by"?: string | null,"internal_note"?: string | null,"source": string,"status"?: string,"test_data": boolean,"updated_at"?: string,"version_no": number,"withdrawn_at"?: string | null,"withdrawn_by"?: string | null,"withdrawn_note"?: string | null,"workspace_id": number
                  }
                  Update: {
                    "application_id"?: number,"byte_size"?: number | null,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"export_ref"?: number | null,"file_name"?: string,"fingerprint"?: string | null,"grant_document_id"?: number,"id"?: never,"internal_approved_at"?: string | null,"internal_approved_by"?: string | null,"internal_note"?: string | null,"source"?: string,"status"?: string,"test_data"?: boolean,"updated_at"?: string,"version_no"?: number,"withdrawn_at"?: string | null,"withdrawn_by"?: string | null,"withdrawn_note"?: string | null,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_application_versions_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_application_versions_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_application_versions_workspace_id_export_ref_fkey"
      columns: ["workspace_id","export_ref"]
isOneToOne: false
      referencedRelation: "grant_exports"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_application_versions_workspace_id_grant_document_id_fkey"
      columns: ["workspace_id","grant_document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","vault_document_id"]
    }
                  ]
                },"grant_applications": {
                  Row: {
                    "client_id": number,"created_at": string,"created_by": string | null,"eligibility_decision": string | null,"id": number,"latest_assessment_id": number | null,"latest_check_id": number | null,"lead_user_id": string | null,"missing_task_id": number | null,"opportunity_id": number,"prep_days": number,"prep_track": string | null,"stage": string,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"created_by"?: string | null,"eligibility_decision"?: string | null,"id"?: never,"latest_assessment_id"?: number | null,"latest_check_id"?: number | null,"lead_user_id"?: string | null,"missing_task_id"?: number | null,"opportunity_id": number,"prep_days"?: number,"prep_track"?: string | null,"stage"?: string,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"created_by"?: string | null,"eligibility_decision"?: string | null,"id"?: never,"latest_assessment_id"?: number | null,"latest_check_id"?: number | null,"lead_user_id"?: string | null,"missing_task_id"?: number | null,"opportunity_id"?: number,"prep_days"?: number,"prep_track"?: string | null,"stage"?: string,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_applications_client_id_missing_task_id_fkey"
      columns: ["client_id","missing_task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_applications_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_applications_latest_assessment_fkey"
      columns: ["workspace_id","latest_assessment_id"]
isOneToOne: false
      referencedRelation: "grant_assessments"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_applications_latest_check_fkey"
      columns: ["latest_check_id"]
isOneToOne: false
      referencedRelation: "grant_eligibility_checks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_applications_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_approval_requests": {
                  Row: {
                    "application_id": number,"client_id": number,"created_at": string,"created_by": string | null,"id": number,"signing_request_id": number,"test_data": boolean,"updated_at": string,"version_id": number,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": number,"client_id": number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"signing_request_id": number,"test_data": boolean,"updated_at"?: string,"version_id": number,"workspace_id": number
                  }
                  Update: {
                    "application_id"?: number,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"signing_request_id"?: number,"test_data"?: boolean,"updated_at"?: string,"version_id"?: number,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_approval_requests_client_id_signing_request_id_fkey"
      columns: ["client_id","signing_request_id"]
isOneToOne: true
      referencedRelation: "signing_requests"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_approval_requests_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_approval_requests_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_approval_requests_workspace_id_version_id_fkey"
      columns: ["workspace_id","version_id"]
isOneToOne: false
      referencedRelation: "grant_application_versions"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_assessments": {
                  Row: {
                    "application_id": number,"brief_id": number | null,"client_id": number,"components": NonNullable<Json>,"computed_at": string,"created_at": string,"eligibility_check_id": number,"engine_version": string,"id": number,"inputs_hash": string,"match_band": string | null,"match_hidden_reason": string | null,"match_points": number | null,"match_possible": number | null,"package_in_hand": number,"package_total": number,"research_confidence": string,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": number,"brief_id"?: number | null,"client_id": number,"components": NonNullable<Json>,"computed_at": string,"created_at"?: string,"eligibility_check_id": number,"engine_version": string,"id"?: never,"inputs_hash": string,"match_band"?: string | null,"match_hidden_reason"?: string | null,"match_points"?: number | null,"match_possible"?: number | null,"package_in_hand": number,"package_total": number,"research_confidence": string,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "application_id"?: number,"brief_id"?: number | null,"client_id"?: number,"components"?: NonNullable<Json>,"computed_at"?: string,"created_at"?: string,"eligibility_check_id"?: number,"engine_version"?: string,"id"?: never,"inputs_hash"?: string,"match_band"?: string | null,"match_hidden_reason"?: string | null,"match_points"?: number | null,"match_possible"?: number | null,"package_in_hand"?: number,"package_total"?: number,"research_confidence"?: string,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_assessments_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_assessments_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_assessments_workspace_id_brief_id_fkey"
      columns: ["workspace_id","brief_id"]
isOneToOne: false
      referencedRelation: "grant_strategy_briefs"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_assessments_workspace_id_eligibility_check_id_fkey"
      columns: ["workspace_id","eligibility_check_id"]
isOneToOne: false
      referencedRelation: "grant_eligibility_checks"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_award_links": {
                  Row: {
                    "award_id": number,"basis": NonNullable<Json>,"created_at": string,"id": number,"match_level": string,"opportunity_id": number,"owner_agency_id": number | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "award_id": number,"basis"?: NonNullable<Json>,"created_at"?: string,"id"?: never,"match_level": string,"opportunity_id": number,"owner_agency_id"?: number | null,"updated_at"?: string
                  }
                  Update: {
                    "award_id"?: number,"basis"?: NonNullable<Json>,"created_at"?: string,"id"?: never,"match_level"?: string,"opportunity_id"?: number,"owner_agency_id"?: number | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_award_links_award_id_fkey"
      columns: ["award_id"]
isOneToOne: false
      referencedRelation: "grant_awards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_award_links_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_award_links_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_award_listings": {
                  Row: {
                    "capped": boolean,"created_at": string,"data_origin": string,"detail_done_at": string | null,"id": number,"listed_at": string | null,"listing": string,"retrieved_from": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "capped"?: boolean,"created_at"?: string,"data_origin": string,"detail_done_at"?: string | null,"id"?: never,"listed_at"?: string | null,"listing": string,"retrieved_from": string,"updated_at"?: string
                  }
                  Update: {
                    "capped"?: boolean,"created_at"?: string,"data_origin"?: string,"detail_done_at"?: string | null,"id"?: never,"listed_at"?: string | null,"listing"?: string,"retrieved_from"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"grant_awards": {
                  Row: {
                    "activity_code": string | null,"amount_obligated_cents": number | null,"amount_total_cents": number | null,"assistance_listings": (string)[],"award_date": string | null,"award_number": string | null,"award_type": string | null,"awarding_agency": string | null,"awarding_sub_agency": string | null,"content_hash": string,"created_at": string,"data_origin": string,"detail_retrieved_at": string | null,"end_date": string | null,"enriched_from": (string)[],"fiscal_year": number | null,"funder_id": number | null,"id": number,"keywords": (string)[],"official_url": string,"opportunity_number": string | null,"place_state": string | null,"program_element": string | null,"raw": Json | null,"recipient_city": string | null,"recipient_classes": (string)[],"recipient_name": string | null,"recipient_state": string | null,"recipient_uei": string | null,"retrieved_at": string,"retrieved_from": string,"search": unknown,"source_id": string,"source_updated_at": string | null,"start_date": string | null,"title": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "activity_code"?: string | null,"amount_obligated_cents"?: number | null,"amount_total_cents"?: number | null,"assistance_listings"?: (string)[],"award_date"?: string | null,"award_number"?: string | null,"award_type"?: string | null,"awarding_agency"?: string | null,"awarding_sub_agency"?: string | null,"content_hash": string,"created_at"?: string,"data_origin": string,"detail_retrieved_at"?: string | null,"end_date"?: string | null,"enriched_from"?: (string)[],"fiscal_year"?: number | null,"funder_id"?: number | null,"id"?: never,"keywords"?: (string)[],"official_url": string,"opportunity_number"?: string | null,"place_state"?: string | null,"program_element"?: string | null,"raw"?: Json | null,"recipient_city"?: string | null,"recipient_classes"?: (string)[],"recipient_name"?: string | null,"recipient_state"?: string | null,"recipient_uei"?: string | null,"retrieved_at"?: string,"retrieved_from": string,"search"?: never,"source_id": string,"source_updated_at"?: string | null,"start_date"?: string | null,"title"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "activity_code"?: string | null,"amount_obligated_cents"?: number | null,"amount_total_cents"?: number | null,"assistance_listings"?: (string)[],"award_date"?: string | null,"award_number"?: string | null,"award_type"?: string | null,"awarding_agency"?: string | null,"awarding_sub_agency"?: string | null,"content_hash"?: string,"created_at"?: string,"data_origin"?: string,"detail_retrieved_at"?: string | null,"end_date"?: string | null,"enriched_from"?: (string)[],"fiscal_year"?: number | null,"funder_id"?: number | null,"id"?: never,"keywords"?: (string)[],"official_url"?: string,"opportunity_number"?: string | null,"place_state"?: string | null,"program_element"?: string | null,"raw"?: Json | null,"recipient_city"?: string | null,"recipient_classes"?: (string)[],"recipient_name"?: string | null,"recipient_state"?: string | null,"recipient_uei"?: string | null,"retrieved_at"?: string,"retrieved_from"?: string,"search"?: never,"source_id"?: string,"source_updated_at"?: string | null,"start_date"?: string | null,"title"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_awards_funder_id_fkey"
      columns: ["funder_id"]
isOneToOne: false
      referencedRelation: "grant_funders"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_brief_build_inputs": {
                  Row: {
                    "brief_id": number,"created_at": string,"inputs": NonNullable<Json>,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "brief_id": number,"created_at"?: string,"inputs": NonNullable<Json>,"updated_at"?: string
                  }
                  Update: {
                    "brief_id"?: number,"created_at"?: string,"inputs"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_brief_build_inputs_brief_id_fkey"
      columns: ["brief_id"]
isOneToOne: true
      referencedRelation: "grant_strategy_briefs"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_brief_claim_refs": {
                  Row: {
                    "award_id": number | null,"brief_id": number,"char_end": number | null,"char_start": number | null,"claim_id": number,"client_id": number,"created_at": string,"fact_id": number | null,"finding_id": number | null,"id": number,"kind": string,"profile_item_id": number | null,"program_id": number | null,"quote": string | null,"ref_claim_id": number | null,"requirement_id": number | null,"section_id": number | null,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "award_id"?: number | null,"brief_id": number,"char_end"?: number | null,"char_start"?: number | null,"claim_id": number,"client_id": number,"created_at"?: string,"fact_id"?: number | null,"finding_id"?: number | null,"id"?: never,"kind": string,"profile_item_id"?: number | null,"program_id"?: number | null,"quote"?: string | null,"ref_claim_id"?: number | null,"requirement_id"?: number | null,"section_id"?: number | null,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "award_id"?: number | null,"brief_id"?: number,"char_end"?: number | null,"char_start"?: number | null,"claim_id"?: number,"client_id"?: number,"created_at"?: string,"fact_id"?: number | null,"finding_id"?: number | null,"id"?: never,"kind"?: string,"profile_item_id"?: number | null,"program_id"?: number | null,"quote"?: string | null,"ref_claim_id"?: number | null,"requirement_id"?: number | null,"section_id"?: number | null,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_brief_claim_refs_award_id_fkey"
      columns: ["award_id"]
isOneToOne: false
      referencedRelation: "grant_awards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_brief_claim_refs_claim_fkey"
      columns: ["brief_id","claim_id"]
isOneToOne: false
      referencedRelation: "grant_brief_claims"
      referencedColumns: ["brief_id","id"]
    },{
      foreignKeyName: "grant_brief_claim_refs_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_brief_claim_refs_profile_item_id_fkey"
      columns: ["profile_item_id"]
isOneToOne: false
      referencedRelation: "grant_profile_items"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_brief_claim_refs_program_id_fkey"
      columns: ["program_id"]
isOneToOne: false
      referencedRelation: "grant_program_details"
      referencedColumns: ["opportunity_id"]
    },{
      foreignKeyName: "grant_brief_claim_refs_ref_claim_fkey"
      columns: ["brief_id","ref_claim_id"]
isOneToOne: false
      referencedRelation: "grant_brief_claims"
      referencedColumns: ["brief_id","id"]
    },{
      foreignKeyName: "grant_brief_claim_refs_requirement_id_fkey"
      columns: ["requirement_id"]
isOneToOne: false
      referencedRelation: "grant_requirements"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_brief_claim_refs_section_id_fkey"
      columns: ["section_id"]
isOneToOne: false
      referencedRelation: "grant_knowledge_sections"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_brief_claim_refs_workspace_id_brief_id_fkey"
      columns: ["workspace_id","brief_id"]
isOneToOne: false
      referencedRelation: "grant_strategy_briefs"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_brief_claim_refs_workspace_id_fact_id_fkey"
      columns: ["workspace_id","fact_id"]
isOneToOne: false
      referencedRelation: "grant_facts"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_brief_claim_refs_workspace_id_finding_id_fkey"
      columns: ["workspace_id","finding_id"]
isOneToOne: false
      referencedRelation: "grant_eligibility_findings"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_brief_claims": {
                  Row: {
                    "brief_id": number,"claim_type": string,"client_id": number,"computed": Json | null,"confidence": string | null,"created_at": string,"id": number,"needed_doc_kind": string | null,"needed_fact_key": string | null,"needed_other": string | null,"needs": string,"origin": string,"position": number,"remove_note": string | null,"removed_at": string | null,"removed_by": string | null,"section": string,"text": string,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "brief_id": number,"claim_type": string,"client_id": number,"computed"?: Json | null,"confidence"?: string | null,"created_at"?: string,"id"?: never,"needed_doc_kind"?: string | null,"needed_fact_key"?: string | null,"needed_other"?: string | null,"needs"?: string,"origin": string,"position": number,"remove_note"?: string | null,"removed_at"?: string | null,"removed_by"?: string | null,"section": string,"text": string,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "brief_id"?: number,"claim_type"?: string,"client_id"?: number,"computed"?: Json | null,"confidence"?: string | null,"created_at"?: string,"id"?: never,"needed_doc_kind"?: string | null,"needed_fact_key"?: string | null,"needed_other"?: string | null,"needs"?: string,"origin"?: string,"position"?: number,"remove_note"?: string | null,"removed_at"?: string | null,"removed_by"?: string | null,"section"?: string,"text"?: string,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_brief_claims_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_brief_claims_workspace_id_brief_id_fkey"
      columns: ["workspace_id","brief_id"]
isOneToOne: false
      referencedRelation: "grant_strategy_briefs"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_budget_lines": {
                  Row: {
                    "ai_derived": boolean,"amount_cents": number | null,"author_kind": string,"basis_kind": string,"basis_ref_key": string | null,"budget_id": number,"category": string,"client_id": number,"created_at": string,"created_by": string | null,"description": string,"funding_source": string,"id": number,"indirect_base_categories": (string)[] | null,"indirect_rate_bp": number | null,"justification": string | null,"period": number,"position": number,"quantity_hundredths": number | null,"quantity_unit": string | null,"run_id": number | null,"unit_cost_cents": number | null,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_derived"?: boolean,"amount_cents"?: never,"author_kind"?: string,"basis_kind": string,"basis_ref_key"?: string | null,"budget_id": number,"category": string,"client_id": number,"created_at"?: string,"created_by"?: string | null,"description": string,"funding_source": string,"id"?: never,"indirect_base_categories"?: (string)[] | null,"indirect_rate_bp"?: number | null,"justification"?: string | null,"period": number,"position": number,"quantity_hundredths"?: number | null,"quantity_unit"?: string | null,"run_id"?: number | null,"unit_cost_cents"?: number | null,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "ai_derived"?: boolean,"amount_cents"?: never,"author_kind"?: string,"basis_kind"?: string,"basis_ref_key"?: string | null,"budget_id"?: number,"category"?: string,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"description"?: string,"funding_source"?: string,"id"?: never,"indirect_base_categories"?: (string)[] | null,"indirect_rate_bp"?: number | null,"justification"?: string | null,"period"?: number,"position"?: number,"quantity_hundredths"?: number | null,"quantity_unit"?: string | null,"run_id"?: number | null,"unit_cost_cents"?: number | null,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_budget_lines_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_budget_lines_workspace_id_budget_id_fkey"
      columns: ["workspace_id","budget_id"]
isOneToOne: false
      referencedRelation: "grant_budgets"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_budget_lines_workspace_id_run_id_fkey"
      columns: ["workspace_id","run_id"]
isOneToOne: false
      referencedRelation: "grant_writing_runs"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_budget_links": {
                  Row: {
                    "client_id": number,"created_at": string,"id": number,"line_id": number,"section_id": number,"sentence_id": number,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"id"?: never,"line_id": number,"section_id": number,"sentence_id": number,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"id"?: never,"line_id"?: number,"section_id"?: number,"sentence_id"?: number,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_budget_links_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_budget_links_workspace_id_line_id_fkey"
      columns: ["workspace_id","line_id"]
isOneToOne: false
      referencedRelation: "grant_budget_lines"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_budget_links_workspace_id_section_id_fkey"
      columns: ["workspace_id","section_id"]
isOneToOne: false
      referencedRelation: "grant_proposal_sections"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_budgets": {
                  Row: {
                    "client_id": number,"confirmed_at": string | null,"confirmed_by": string | null,"created_at": string,"created_by": string | null,"current": boolean,"id": number,"input_id": number,"periods": number,"proposal_error": string | null,"proposal_id": number,"proposal_requested_at": string | null,"proposal_requested_by": string | null,"status": string,"unlinked_notes": NonNullable<Json>,"updated_at": string,"version_no": number,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"confirmed_at"?: string | null,"confirmed_by"?: string | null,"created_at"?: string,"created_by"?: string | null,"current"?: boolean,"id"?: never,"input_id": number,"periods": number,"proposal_error"?: string | null,"proposal_id": number,"proposal_requested_at"?: string | null,"proposal_requested_by"?: string | null,"status"?: string,"unlinked_notes"?: NonNullable<Json>,"updated_at"?: string,"version_no": number,"workspace_id": number
                  }
                  Update: {
                    "client_id"?: number,"confirmed_at"?: string | null,"confirmed_by"?: string | null,"created_at"?: string,"created_by"?: string | null,"current"?: boolean,"id"?: never,"input_id"?: number,"periods"?: number,"proposal_error"?: string | null,"proposal_id"?: number,"proposal_requested_at"?: string | null,"proposal_requested_by"?: string | null,"status"?: string,"unlinked_notes"?: NonNullable<Json>,"updated_at"?: string,"version_no"?: number,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_budgets_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_budgets_workspace_id_input_id_fkey"
      columns: ["workspace_id","input_id"]
isOneToOne: false
      referencedRelation: "grant_writer_inputs"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_budgets_workspace_id_proposal_id_fkey"
      columns: ["workspace_id","proposal_id"]
isOneToOne: false
      referencedRelation: "grant_proposals"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_client_approvals": {
                  Row: {
                    "application_id": number,"approver_contact_id": number | null,"approver_name": string | null,"approver_title": string | null,"authority_confirmed": boolean | null,"client_decided_at": string | null,"client_decided_tz": string | null,"client_id": number,"created_at": string,"decision": string,"evidence_document_id": number | null,"fingerprint_approved": string | null,"id": number,"method": string | null,"note": string | null,"recorded_at": string,"recorded_by": string | null,"revokes_id": number | null,"signing_request_id": number | null,"statement_version": string | null,"test_data": boolean,"updated_at": string,"version_id": number,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": number,"approver_contact_id"?: number | null,"approver_name"?: string | null,"approver_title"?: string | null,"authority_confirmed"?: boolean | null,"client_decided_at"?: string | null,"client_decided_tz"?: string | null,"client_id": number,"created_at"?: string,"decision": string,"evidence_document_id"?: number | null,"fingerprint_approved"?: string | null,"id"?: never,"method"?: string | null,"note"?: string | null,"recorded_at"?: string,"recorded_by"?: string | null,"revokes_id"?: number | null,"signing_request_id"?: number | null,"statement_version"?: string | null,"test_data": boolean,"updated_at"?: string,"version_id": number,"workspace_id": number
                  }
                  Update: {
                    "application_id"?: number,"approver_contact_id"?: number | null,"approver_name"?: string | null,"approver_title"?: string | null,"authority_confirmed"?: boolean | null,"client_decided_at"?: string | null,"client_decided_tz"?: string | null,"client_id"?: number,"created_at"?: string,"decision"?: string,"evidence_document_id"?: number | null,"fingerprint_approved"?: string | null,"id"?: never,"method"?: string | null,"note"?: string | null,"recorded_at"?: string,"recorded_by"?: string | null,"revokes_id"?: number | null,"signing_request_id"?: number | null,"statement_version"?: string | null,"test_data"?: boolean,"updated_at"?: string,"version_id"?: number,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_client_approvals_client_id_signing_request_id_fkey"
      columns: ["client_id","signing_request_id"]
isOneToOne: false
      referencedRelation: "signing_requests"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_client_approvals_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_client_approvals_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_client_approvals_workspace_id_evidence_document_id_fkey"
      columns: ["workspace_id","evidence_document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","vault_document_id"]
    },{
      foreignKeyName: "grant_client_approvals_workspace_id_revokes_id_fkey"
      columns: ["workspace_id","revokes_id"]
isOneToOne: true
      referencedRelation: "grant_client_approvals"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_client_approvals_workspace_id_version_id_fkey"
      columns: ["workspace_id","version_id"]
isOneToOne: false
      referencedRelation: "grant_application_versions"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_closeouts": {
                  Row: {
                    "application_id": number,"client_id": number,"closed_out_on": string | null,"closeout_document_id": number | null,"created_at": string,"final_report_on": string | null,"id": number,"note": string | null,"recorded_at": string,"recorded_by": string | null,"test_data": boolean,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": number,"client_id": number,"closed_out_on"?: string | null,"closeout_document_id"?: number | null,"created_at"?: string,"final_report_on"?: string | null,"id"?: never,"note"?: string | null,"recorded_at"?: string,"recorded_by"?: string | null,"test_data": boolean,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "application_id"?: number,"client_id"?: number,"closed_out_on"?: string | null,"closeout_document_id"?: number | null,"created_at"?: string,"final_report_on"?: string | null,"id"?: never,"note"?: string | null,"recorded_at"?: string,"recorded_by"?: string | null,"test_data"?: boolean,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_closeouts_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_closeouts_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_closeouts_workspace_id_closeout_document_id_fkey"
      columns: ["workspace_id","closeout_document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","vault_document_id"]
    }
                  ]
                },"grant_document_consents": {
                  Row: {
                    "applicant_not_reviewer": boolean,"application_id": number | null,"client_id": number,"created_at": string,"document_id": number,"evidence_document_id": number,"id": number,"purpose": string,"recorded_by": string | null,"revoked_at": string | null,"scope": string,"signed_on": string,"signer_name": string,"signer_role": string,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "applicant_not_reviewer": boolean,"application_id"?: number | null,"client_id": number,"created_at"?: string,"document_id": number,"evidence_document_id": number,"id"?: never,"purpose": string,"recorded_by"?: string | null,"revoked_at"?: string | null,"scope": string,"signed_on": string,"signer_name": string,"signer_role": string,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "applicant_not_reviewer"?: boolean,"application_id"?: number | null,"client_id"?: number,"created_at"?: string,"document_id"?: number,"evidence_document_id"?: number,"id"?: never,"purpose"?: string,"recorded_by"?: string | null,"revoked_at"?: string | null,"scope"?: string,"signed_on"?: string,"signer_name"?: string,"signer_role"?: string,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_document_consents_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_document_consents_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_document_consents_workspace_id_document_id_fkey"
      columns: ["workspace_id","document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_document_consents_workspace_id_evidence_document_id_fkey"
      columns: ["workspace_id","evidence_document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_documents": {
                  Row: {
                    "client_id": number,"company_id": number,"created_at": string,"doc_date": string | null,"id": number,"kind": string,"linked_by": string | null,"pages": number | null,"retried_at": string | null,"scan_status": string,"text_status": string,"unscanned_ack_at": string | null,"unscanned_ack_by": string | null,"updated_at": string,"valid_until": string | null,"vault_document_id": number,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"company_id": number,"created_at"?: string,"doc_date"?: string | null,"id"?: never,"kind": string,"linked_by"?: string | null,"pages"?: number | null,"retried_at"?: string | null,"scan_status"?: string,"text_status"?: string,"unscanned_ack_at"?: string | null,"unscanned_ack_by"?: string | null,"updated_at"?: string,"valid_until"?: string | null,"vault_document_id": number,"workspace_id": number
                  }
                  Update: {
                    "client_id"?: number,"company_id"?: number,"created_at"?: string,"doc_date"?: string | null,"id"?: never,"kind"?: string,"linked_by"?: string | null,"pages"?: number | null,"retried_at"?: string | null,"scan_status"?: string,"text_status"?: string,"unscanned_ack_at"?: string | null,"unscanned_ack_by"?: string | null,"updated_at"?: string,"valid_until"?: string | null,"vault_document_id"?: number,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_documents_client_id_company_id_vault_document_id_fkey"
      columns: ["client_id","company_id","vault_document_id"]
isOneToOne: false
      referencedRelation: "vault_documents"
      referencedColumns: ["client_id","company_id","id"]
    },{
      foreignKeyName: "grant_documents_client_id_company_id_workspace_id_fkey"
      columns: ["client_id","company_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","company_id","id"]
    }
                  ]
                },"grant_eligibility_checks": {
                  Row: {
                    "application_id": number,"checked_at": string,"checked_by": string | null,"client_id": number,"created_at": string,"days_left": number | null,"decision": string,"engine_version": string,"facts_used": NonNullable<Json>,"id": number,"opportunity_hash": string,"opportunity_id": number,"opportunity_status": string,"readiness": string | null,"reasons": (string)[],"requirement_review_id": number | null,"trigger": string,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": number,"checked_at": string,"checked_by"?: string | null,"client_id": number,"created_at"?: string,"days_left"?: number | null,"decision": string,"engine_version": string,"facts_used"?: NonNullable<Json>,"id"?: never,"opportunity_hash": string,"opportunity_id": number,"opportunity_status": string,"readiness"?: string | null,"reasons"?: (string)[],"requirement_review_id"?: number | null,"trigger": string,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "application_id"?: number,"checked_at"?: string,"checked_by"?: string | null,"client_id"?: number,"created_at"?: string,"days_left"?: number | null,"decision"?: string,"engine_version"?: string,"facts_used"?: NonNullable<Json>,"id"?: never,"opportunity_hash"?: string,"opportunity_id"?: number,"opportunity_status"?: string,"readiness"?: string | null,"reasons"?: (string)[],"requirement_review_id"?: number | null,"trigger"?: string,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_eligibility_checks_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_eligibility_checks_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_eligibility_checks_requirement_review_id_fkey"
      columns: ["requirement_review_id"]
isOneToOne: false
      referencedRelation: "grant_requirement_reviews"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_eligibility_checks_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_eligibility_findings": {
                  Row: {
                    "action": string | null,"cause": string | null,"check_id": number,"citation_section": string | null,"citation_url": string,"created_at": string,"explanation": string,"fact_id": number | null,"id": number,"kind": string,"missing": string | null,"outcome": string,"requirement_id": number | null,"requirement_text": string,"severity": string,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "action"?: string | null,"cause"?: string | null,"check_id": number,"citation_section"?: string | null,"citation_url": string,"created_at"?: string,"explanation": string,"fact_id"?: number | null,"id"?: never,"kind": string,"missing"?: string | null,"outcome": string,"requirement_id"?: number | null,"requirement_text": string,"severity": string,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "action"?: string | null,"cause"?: string | null,"check_id"?: number,"citation_section"?: string | null,"citation_url"?: string,"created_at"?: string,"explanation"?: string,"fact_id"?: number | null,"id"?: never,"kind"?: string,"missing"?: string | null,"outcome"?: string,"requirement_id"?: number | null,"requirement_text"?: string,"severity"?: string,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_eligibility_findings_requirement_id_fkey"
      columns: ["requirement_id"]
isOneToOne: false
      referencedRelation: "grant_requirements"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_eligibility_findings_workspace_id_check_id_fkey"
      columns: ["workspace_id","check_id"]
isOneToOne: false
      referencedRelation: "grant_eligibility_checks"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_eligibility_findings_workspace_id_fact_id_fkey"
      columns: ["workspace_id","fact_id"]
isOneToOne: false
      referencedRelation: "grant_facts"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_exports": {
                  Row: {
                    "begun_vault_document_id": number | null,"client_id": number,"consumed_at": string | null,"content_hash": string,"created_at": string,"created_by": string | null,"data_origin": string,"format": string,"grant_document_id": number | null,"id": number,"manifest": NonNullable<Json>,"manifest_hash": string,"proposal_id": number,"purpose": string,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "begun_vault_document_id"?: number | null,"client_id": number,"consumed_at"?: string | null,"content_hash": string,"created_at"?: string,"created_by"?: string | null,"data_origin": string,"format": string,"grant_document_id"?: number | null,"id"?: never,"manifest": NonNullable<Json>,"manifest_hash": string,"proposal_id": number,"purpose": string,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "begun_vault_document_id"?: number | null,"client_id"?: number,"consumed_at"?: string | null,"content_hash"?: string,"created_at"?: string,"created_by"?: string | null,"data_origin"?: string,"format"?: string,"grant_document_id"?: number | null,"id"?: never,"manifest"?: NonNullable<Json>,"manifest_hash"?: string,"proposal_id"?: number,"purpose"?: string,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_exports_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_exports_workspace_id_grant_document_id_fkey"
      columns: ["workspace_id","grant_document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_exports_workspace_id_proposal_id_fkey"
      columns: ["workspace_id","proposal_id"]
isOneToOne: false
      referencedRelation: "grant_proposals"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_facts": {
                  Row: {
                    "ai_run_id": number | null,"checked_on": string | null,"claim": string,"client_id": number,"confirm_note": string | null,"confirmed_at": string | null,"confirmed_by": string | null,"created_at": string,"created_by": string | null,"document_id": number | null,"extraction_confidence": number | null,"field_key": string | null,"id": number,"location": string | null,"quote": string | null,"reject_note": string | null,"rejected_at": string | null,"rejected_by": string | null,"requirement_id": number | null,"source": string,"state": string,"supersedes_id": number | null,"updated_at": string,"valid_until": string | null,"value": Json | null,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_run_id"?: number | null,"checked_on"?: string | null,"claim": string,"client_id": number,"confirm_note"?: string | null,"confirmed_at"?: string | null,"confirmed_by"?: string | null,"created_at"?: string,"created_by"?: string | null,"document_id"?: number | null,"extraction_confidence"?: number | null,"field_key"?: string | null,"id"?: never,"location"?: string | null,"quote"?: string | null,"reject_note"?: string | null,"rejected_at"?: string | null,"rejected_by"?: string | null,"requirement_id"?: number | null,"source": string,"state"?: string,"supersedes_id"?: number | null,"updated_at"?: string,"valid_until"?: string | null,"value"?: Json | null,"workspace_id": number
                  }
                  Update: {
                    "ai_run_id"?: number | null,"checked_on"?: string | null,"claim"?: string,"client_id"?: number,"confirm_note"?: string | null,"confirmed_at"?: string | null,"confirmed_by"?: string | null,"created_at"?: string,"created_by"?: string | null,"document_id"?: number | null,"extraction_confidence"?: number | null,"field_key"?: string | null,"id"?: never,"location"?: string | null,"quote"?: string | null,"reject_note"?: string | null,"rejected_at"?: string | null,"rejected_by"?: string | null,"requirement_id"?: number | null,"source"?: string,"state"?: string,"supersedes_id"?: number | null,"updated_at"?: string,"valid_until"?: string | null,"value"?: Json | null,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_facts_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_facts_requirement_id_fkey"
      columns: ["requirement_id"]
isOneToOne: false
      referencedRelation: "grant_requirements"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_facts_workspace_ai_run_fkey"
      columns: ["workspace_id","ai_run_id"]
isOneToOne: false
      referencedRelation: "grant_ai_runs"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_facts_workspace_id_document_id_fkey"
      columns: ["workspace_id","document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","vault_document_id"]
    },{
      foreignKeyName: "grant_facts_workspace_id_supersedes_id_fkey"
      columns: ["workspace_id","supersedes_id"]
isOneToOne: true
      referencedRelation: "grant_facts"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_funder_codes": {
                  Row: {
                    "code": string,"created_at": string,"funder_id": number,"id": number,"source_key": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"created_at"?: string,"funder_id": number,"id"?: never,"source_key": string,"updated_at"?: string
                  }
                  Update: {
                    "code"?: string,"created_at"?: string,"funder_id"?: number,"id"?: never,"source_key"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_funder_codes_funder_id_fkey"
      columns: ["funder_id"]
isOneToOne: false
      referencedRelation: "grant_funders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_funder_codes_source_key_fkey"
      columns: ["source_key"]
isOneToOne: false
      referencedRelation: "grant_sources"
      referencedColumns: ["key"]
    }
                  ]
                },"grant_funder_events": {
                  Row: {
                    "application_id": number,"channel": string,"client_id": number,"created_at": string,"document_id": number | null,"follow_up_due_at": string | null,"follow_up_milestone_id": number | null,"id": number,"kind": string,"occurred_at": string,"occurred_tz": string,"recorded_at": string,"recorded_by": string | null,"submission_id": number,"summary": string | null,"test_data": boolean,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": number,"channel": string,"client_id": number,"created_at"?: string,"document_id"?: number | null,"follow_up_due_at"?: string | null,"follow_up_milestone_id"?: number | null,"id"?: never,"kind": string,"occurred_at": string,"occurred_tz": string,"recorded_at"?: string,"recorded_by"?: string | null,"submission_id": number,"summary"?: string | null,"test_data": boolean,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "application_id"?: number,"channel"?: string,"client_id"?: number,"created_at"?: string,"document_id"?: number | null,"follow_up_due_at"?: string | null,"follow_up_milestone_id"?: number | null,"id"?: never,"kind"?: string,"occurred_at"?: string,"occurred_tz"?: string,"recorded_at"?: string,"recorded_by"?: string | null,"submission_id"?: number,"summary"?: string | null,"test_data"?: boolean,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_funder_events_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_funder_events_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_funder_events_workspace_id_document_id_fkey"
      columns: ["workspace_id","document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","vault_document_id"]
    },{
      foreignKeyName: "grant_funder_events_workspace_id_follow_up_milestone_id_fkey"
      columns: ["workspace_id","follow_up_milestone_id"]
isOneToOne: false
      referencedRelation: "grant_milestones"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_funder_events_workspace_id_submission_id_fkey"
      columns: ["workspace_id","submission_id"]
isOneToOne: false
      referencedRelation: "grant_submissions"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_funder_profiles": {
                  Row: {
                    "as_of": string | null,"built_at": string,"created_at": string,"data_origin": string,"dropped_unclear": number,"dropped_unsupported": number,"funder_id": number | null,"id": number,"inferred_count": number,"inputs_hash": string,"opportunity_hash": string | null,"opportunity_id": number | null,"owner_agency_id": number | null,"pattern_award_ids": (number)[] | null,"prompt_versions": NonNullable<Json>,"published_count": number,"sections_read": number,"sections_total": number,"source_text_hashes": (string)[],"source_version_ids": (number)[],"status": string,"unclear_items": NonNullable<Json>,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "as_of"?: string | null,"built_at"?: string,"created_at"?: string,"data_origin": string,"dropped_unclear"?: number,"dropped_unsupported"?: number,"funder_id"?: number | null,"id"?: never,"inferred_count"?: number,"inputs_hash": string,"opportunity_hash"?: string | null,"opportunity_id"?: number | null,"owner_agency_id"?: number | null,"pattern_award_ids"?: (number)[] | null,"prompt_versions"?: NonNullable<Json>,"published_count"?: number,"sections_read"?: number,"sections_total"?: number,"source_text_hashes"?: (string)[],"source_version_ids": (number)[],"status": string,"unclear_items"?: NonNullable<Json>,"updated_at"?: string,"version": number
                  }
                  Update: {
                    "as_of"?: string | null,"built_at"?: string,"created_at"?: string,"data_origin"?: string,"dropped_unclear"?: number,"dropped_unsupported"?: number,"funder_id"?: number | null,"id"?: never,"inferred_count"?: number,"inputs_hash"?: string,"opportunity_hash"?: string | null,"opportunity_id"?: number | null,"owner_agency_id"?: number | null,"pattern_award_ids"?: (number)[] | null,"prompt_versions"?: NonNullable<Json>,"published_count"?: number,"sections_read"?: number,"sections_total"?: number,"source_text_hashes"?: (string)[],"source_version_ids"?: (number)[],"status"?: string,"unclear_items"?: NonNullable<Json>,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_funder_profiles_funder_id_fkey"
      columns: ["funder_id"]
isOneToOne: false
      referencedRelation: "grant_funders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_funder_profiles_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_funder_profiles_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_funders": {
                  Row: {
                    "created_at": string,"created_by": string | null,"data_origin": string,"funder_key": string,"id": number,"jurisdiction": string | null,"kind": string,"name": string,"parent_funder_id": number | null,"retrieved_from": string,"updated_at": string,"website_url": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"data_origin": string,"funder_key": string,"id"?: never,"jurisdiction"?: string | null,"kind": string,"name": string,"parent_funder_id"?: number | null,"retrieved_from": string,"updated_at"?: string,"website_url"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"data_origin"?: string,"funder_key"?: string,"id"?: never,"jurisdiction"?: string | null,"kind"?: string,"name"?: string,"parent_funder_id"?: number | null,"retrieved_from"?: string,"updated_at"?: string,"website_url"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_funders_parent_funder_id_fkey"
      columns: ["parent_funder_id"]
isOneToOne: false
      referencedRelation: "grant_funders"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_jobs": {
                  Row: {
                    "attempts": number,"client_id": number | null,"created_at": string,"dedupe_key": string | null,"finished_at": string | null,"id": number,"kind": string,"last_error_code": string | null,"locked_until": string | null,"max_attempts": number,"payload": NonNullable<Json>,"run_after": string,"started_at": string | null,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"client_id"?: number | null,"created_at"?: string,"dedupe_key"?: string | null,"finished_at"?: string | null,"id"?: never,"kind": string,"last_error_code"?: string | null,"locked_until"?: string | null,"max_attempts"?: number,"payload"?: NonNullable<Json>,"run_after"?: string,"started_at"?: string | null,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "attempts"?: number,"client_id"?: number | null,"created_at"?: string,"dedupe_key"?: string | null,"finished_at"?: string | null,"id"?: never,"kind"?: string,"last_error_code"?: string | null,"locked_until"?: string | null,"max_attempts"?: number,"payload"?: NonNullable<Json>,"run_after"?: string,"started_at"?: string | null,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_jobs_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_knowledge_items": {
                  Row: {
                    "assistance_listings": (string)[],"attribution_text": string | null,"author_type": string,"created_at": string,"created_by": string | null,"current_version_id": number | null,"data_origin": string,"doc_type": string,"effective_date": string | null,"evidence_label": string,"excluded_reason": string | null,"freshness_days": number | null,"funder_id": number | null,"id": number,"last_check_code": string | null,"last_checked_at": string | null,"licence_basis": string | null,"licence_expires_on": string | null,"licence_reference": string | null,"licence_scope": (string)[] | null,"licence_status": string,"max_quote_words": number | null,"mirror_url": string | null,"next_check_at": string | null,"opportunity_id": number | null,"owner_agency_id": number | null,"publisher": string | null,"retrieved_from": string,"reviewed_at": string | null,"reviewed_by": string | null,"revoked_at": string | null,"scope": string,"source_url": string | null,"summary_note": string | null,"superseded_by": number | null,"third_party_flags": (string)[],"title": string,"updated_at": string,"version_label": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "assistance_listings"?: (string)[],"attribution_text"?: string | null,"author_type"?: string,"created_at"?: string,"created_by"?: string | null,"current_version_id"?: number | null,"data_origin": string,"doc_type": string,"effective_date"?: string | null,"evidence_label": string,"excluded_reason"?: string | null,"freshness_days"?: number | null,"funder_id"?: number | null,"id"?: never,"last_check_code"?: string | null,"last_checked_at"?: string | null,"licence_basis"?: string | null,"licence_expires_on"?: string | null,"licence_reference"?: string | null,"licence_scope"?: (string)[] | null,"licence_status": string,"max_quote_words"?: number | null,"mirror_url"?: string | null,"next_check_at"?: string | null,"opportunity_id"?: number | null,"owner_agency_id"?: number | null,"publisher"?: string | null,"retrieved_from": string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"revoked_at"?: string | null,"scope": string,"source_url"?: string | null,"summary_note"?: string | null,"superseded_by"?: number | null,"third_party_flags"?: (string)[],"title": string,"updated_at"?: string,"version_label"?: string | null
                  }
                  Update: {
                    "assistance_listings"?: (string)[],"attribution_text"?: string | null,"author_type"?: string,"created_at"?: string,"created_by"?: string | null,"current_version_id"?: number | null,"data_origin"?: string,"doc_type"?: string,"effective_date"?: string | null,"evidence_label"?: string,"excluded_reason"?: string | null,"freshness_days"?: number | null,"funder_id"?: number | null,"id"?: never,"last_check_code"?: string | null,"last_checked_at"?: string | null,"licence_basis"?: string | null,"licence_expires_on"?: string | null,"licence_reference"?: string | null,"licence_scope"?: (string)[] | null,"licence_status"?: string,"max_quote_words"?: number | null,"mirror_url"?: string | null,"next_check_at"?: string | null,"opportunity_id"?: number | null,"owner_agency_id"?: number | null,"publisher"?: string | null,"retrieved_from"?: string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"revoked_at"?: string | null,"scope"?: string,"source_url"?: string | null,"summary_note"?: string | null,"superseded_by"?: number | null,"third_party_flags"?: (string)[],"title"?: string,"updated_at"?: string,"version_label"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_knowledge_items_current_version_fkey"
      columns: ["current_version_id"]
isOneToOne: false
      referencedRelation: "grant_knowledge_versions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_knowledge_items_funder_id_fkey"
      columns: ["funder_id"]
isOneToOne: false
      referencedRelation: "grant_funders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_knowledge_items_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_knowledge_items_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_knowledge_items_superseded_by_fkey"
      columns: ["superseded_by"]
isOneToOne: false
      referencedRelation: "grant_knowledge_items"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_knowledge_sections": {
                  Row: {
                    "char_end": number,"char_start": number,"created_at": string,"heading": string | null,"id": number,"item_id": number,"owner_agency_id": number | null,"page_from": number | null,"page_to": number | null,"search": unknown,"section_hash": string,"section_kind": string,"section_no": number,"text": string | null,"updated_at": string,"version_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "char_end": number,"char_start": number,"created_at"?: string,"heading"?: string | null,"id"?: never,"item_id": number,"owner_agency_id"?: number | null,"page_from"?: number | null,"page_to"?: number | null,"search"?: never,"section_hash": string,"section_kind"?: string,"section_no": number,"text"?: string | null,"updated_at"?: string,"version_id": number
                  }
                  Update: {
                    "char_end"?: number,"char_start"?: number,"created_at"?: string,"heading"?: string | null,"id"?: never,"item_id"?: number,"owner_agency_id"?: number | null,"page_from"?: number | null,"page_to"?: number | null,"search"?: never,"section_hash"?: string,"section_kind"?: string,"section_no"?: number,"text"?: string | null,"updated_at"?: string,"version_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_knowledge_sections_item_id_fkey"
      columns: ["item_id"]
isOneToOne: false
      referencedRelation: "grant_knowledge_items"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_knowledge_sections_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_knowledge_sections_version_id_fkey"
      columns: ["version_id"]
isOneToOne: false
      referencedRelation: "grant_knowledge_versions"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_knowledge_versions": {
                  Row: {
                    "bytes": number | null,"created_at": string,"data_origin": string,"etag": string | null,"final_url": string | null,"fold_version": number,"http_status": number | null,"id": number,"item_id": number,"last_modified": string | null,"mime": string | null,"owner_agency_id": number | null,"page_starts": (number)[],"pages": number | null,"raw_sha256": string | null,"retrieved_at": string,"retrieved_from": string,"text_hash": string,"text_status": string,"text_stored": boolean,"updated_at": string,"url_fetched": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "bytes"?: number | null,"created_at"?: string,"data_origin": string,"etag"?: string | null,"final_url"?: string | null,"fold_version"?: number,"http_status"?: number | null,"id"?: never,"item_id": number,"last_modified"?: string | null,"mime"?: string | null,"owner_agency_id"?: number | null,"page_starts": (number)[],"pages"?: number | null,"raw_sha256"?: string | null,"retrieved_at"?: string,"retrieved_from": string,"text_hash": string,"text_status": string,"text_stored"?: boolean,"updated_at"?: string,"url_fetched"?: string | null
                  }
                  Update: {
                    "bytes"?: number | null,"created_at"?: string,"data_origin"?: string,"etag"?: string | null,"final_url"?: string | null,"fold_version"?: number,"http_status"?: number | null,"id"?: never,"item_id"?: number,"last_modified"?: string | null,"mime"?: string | null,"owner_agency_id"?: number | null,"page_starts"?: (number)[],"pages"?: number | null,"raw_sha256"?: string | null,"retrieved_at"?: string,"retrieved_from"?: string,"text_hash"?: string,"text_status"?: string,"text_stored"?: boolean,"updated_at"?: string,"url_fetched"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_knowledge_versions_item_id_fkey"
      columns: ["item_id"]
isOneToOne: false
      referencedRelation: "grant_knowledge_items"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_knowledge_versions_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_milestones": {
                  Row: {
                    "application_id": number,"client_id": number,"closed_by_submission_id": number | null,"created_at": string,"created_by": string | null,"due_tz": string,"id": number,"kind": string,"label": string | null,"offset_days": number | null,"planned_from_close_at": string | null,"task_id": number,"test_data": boolean,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": number,"client_id": number,"closed_by_submission_id"?: number | null,"created_at"?: string,"created_by"?: string | null,"due_tz": string,"id"?: never,"kind": string,"label"?: string | null,"offset_days"?: number | null,"planned_from_close_at"?: string | null,"task_id": number,"test_data": boolean,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "application_id"?: number,"client_id"?: number,"closed_by_submission_id"?: number | null,"created_at"?: string,"created_by"?: string | null,"due_tz"?: string,"id"?: never,"kind"?: string,"label"?: string | null,"offset_days"?: number | null,"planned_from_close_at"?: string | null,"task_id"?: number,"test_data"?: boolean,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_milestones_client_id_task_id_fkey"
      columns: ["client_id","task_id"]
isOneToOne: true
      referencedRelation: "tasks"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_milestones_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_milestones_closed_by_submission_fkey"
      columns: ["workspace_id","closed_by_submission_id"]
isOneToOne: false
      referencedRelation: "grant_submissions"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_milestones_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_opportunities": {
                  Row: {
                    "activities": string | null,"additional_info_url": string | null,"applicant_codes": (string)[],"archive_date": string | null,"assistance_listings": (string)[],"attachments": NonNullable<Json>,"award_ceiling_cents": number | null,"award_floor_cents": number | null,"backend": string | null,"close_at": string | null,"close_date": string | null,"close_date_text": string | null,"close_time_basis": string,"close_tz": string | null,"content_hash": string,"cost_sharing": boolean | null,"created_at": string,"created_by": string | null,"data_origin": string,"description": string | null,"detail_retrieved_at": string | null,"eligibility_text": string | null,"expected_awards": number | null,"funder_code": string | null,"funder_name": string | null,"id": number,"instruments": (string)[],"is_grant": boolean | null,"last_verified_at": string | null,"locations": (string)[] | null,"official_url": string,"open_date": string | null,"opportunity_number": string | null,"owner_agency_id": number | null,"raw": Json | null,"recheck_due": string | null,"record_type": string,"retrieved_at": string,"retrieved_from": string | null,"review_note": string | null,"review_state": string | null,"reviewed_at": string | null,"reviewed_by": string | null,"rolling": boolean,"search": unknown,"simpler_id": string | null,"source_id": string,"source_key": string,"source_missing_at": string | null,"source_seen_at": string | null,"source_status": string,"source_updated_at": string | null,"submission_text": string | null,"title": string,"total_funding_cents": number | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "activities"?: string | null,"additional_info_url"?: string | null,"applicant_codes"?: (string)[],"archive_date"?: string | null,"assistance_listings"?: (string)[],"attachments"?: NonNullable<Json>,"award_ceiling_cents"?: number | null,"award_floor_cents"?: number | null,"backend"?: string | null,"close_at"?: string | null,"close_date"?: string | null,"close_date_text"?: string | null,"close_time_basis"?: string,"close_tz"?: string | null,"content_hash": string,"cost_sharing"?: boolean | null,"created_at"?: string,"created_by"?: string | null,"data_origin": string,"description"?: string | null,"detail_retrieved_at"?: string | null,"eligibility_text"?: string | null,"expected_awards"?: number | null,"funder_code"?: string | null,"funder_name"?: string | null,"id"?: never,"instruments"?: (string)[],"is_grant"?: never,"last_verified_at"?: string | null,"locations"?: (string)[] | null,"official_url": string,"open_date"?: string | null,"opportunity_number"?: string | null,"owner_agency_id"?: number | null,"raw"?: Json | null,"recheck_due"?: string | null,"record_type"?: string,"retrieved_at"?: string,"retrieved_from"?: string | null,"review_note"?: string | null,"review_state"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"rolling"?: boolean,"search"?: never,"simpler_id"?: string | null,"source_id": string,"source_key": string,"source_missing_at"?: string | null,"source_seen_at"?: string | null,"source_status": string,"source_updated_at"?: string | null,"submission_text"?: string | null,"title": string,"total_funding_cents"?: number | null,"updated_at"?: string
                  }
                  Update: {
                    "activities"?: string | null,"additional_info_url"?: string | null,"applicant_codes"?: (string)[],"archive_date"?: string | null,"assistance_listings"?: (string)[],"attachments"?: NonNullable<Json>,"award_ceiling_cents"?: number | null,"award_floor_cents"?: number | null,"backend"?: string | null,"close_at"?: string | null,"close_date"?: string | null,"close_date_text"?: string | null,"close_time_basis"?: string,"close_tz"?: string | null,"content_hash"?: string,"cost_sharing"?: boolean | null,"created_at"?: string,"created_by"?: string | null,"data_origin"?: string,"description"?: string | null,"detail_retrieved_at"?: string | null,"eligibility_text"?: string | null,"expected_awards"?: number | null,"funder_code"?: string | null,"funder_name"?: string | null,"id"?: never,"instruments"?: (string)[],"is_grant"?: never,"last_verified_at"?: string | null,"locations"?: (string)[] | null,"official_url"?: string,"open_date"?: string | null,"opportunity_number"?: string | null,"owner_agency_id"?: number | null,"raw"?: Json | null,"recheck_due"?: string | null,"record_type"?: string,"retrieved_at"?: string,"retrieved_from"?: string | null,"review_note"?: string | null,"review_state"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"rolling"?: boolean,"search"?: never,"simpler_id"?: string | null,"source_id"?: string,"source_key"?: string,"source_missing_at"?: string | null,"source_seen_at"?: string | null,"source_status"?: string,"source_updated_at"?: string | null,"submission_text"?: string | null,"title"?: string,"total_funding_cents"?: number | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_opportunities_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_opportunities_source_key_fkey"
      columns: ["source_key"]
isOneToOne: false
      referencedRelation: "grant_sources"
      referencedColumns: ["key"]
    }
                  ]
                },"grant_opportunity_changes": {
                  Row: {
                    "after": NonNullable<Json>,"before": NonNullable<Json>,"created_at": string,"detected_at": string,"fields": (string)[],"id": number,"opportunity_id": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "after": NonNullable<Json>,"before": NonNullable<Json>,"created_at"?: string,"detected_at"?: string,"fields": (string)[],"id"?: never,"opportunity_id": number,"updated_at"?: string
                  }
                  Update: {
                    "after"?: NonNullable<Json>,"before"?: NonNullable<Json>,"created_at"?: string,"detected_at"?: string,"fields"?: (string)[],"id"?: never,"opportunity_id"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_opportunity_changes_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_outcomes": {
                  Row: {
                    "amount_awarded_cents": number | null,"application_id": number,"award_number": string | null,"client_id": number,"correction_note": string | null,"created_at": string,"decided_on": string,"decision": string,"feedback_document_id": number | null,"feedback_score_text": string | null,"feedback_summary": string | null,"id": number,"match_required_cents": number | null,"notice_document_id": number | null,"period_end": string | null,"period_start": string | null,"recorded_at": string,"recorded_by": string | null,"submission_id": number,"supersedes_id": number | null,"test_data": boolean,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_awarded_cents"?: number | null,"application_id": number,"award_number"?: string | null,"client_id": number,"correction_note"?: string | null,"created_at"?: string,"decided_on": string,"decision": string,"feedback_document_id"?: number | null,"feedback_score_text"?: string | null,"feedback_summary"?: string | null,"id"?: never,"match_required_cents"?: number | null,"notice_document_id"?: number | null,"period_end"?: string | null,"period_start"?: string | null,"recorded_at"?: string,"recorded_by"?: string | null,"submission_id": number,"supersedes_id"?: number | null,"test_data": boolean,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "amount_awarded_cents"?: number | null,"application_id"?: number,"award_number"?: string | null,"client_id"?: number,"correction_note"?: string | null,"created_at"?: string,"decided_on"?: string,"decision"?: string,"feedback_document_id"?: number | null,"feedback_score_text"?: string | null,"feedback_summary"?: string | null,"id"?: never,"match_required_cents"?: number | null,"notice_document_id"?: number | null,"period_end"?: string | null,"period_start"?: string | null,"recorded_at"?: string,"recorded_by"?: string | null,"submission_id"?: number,"supersedes_id"?: number | null,"test_data"?: boolean,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_outcomes_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_outcomes_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_outcomes_workspace_id_feedback_document_id_fkey"
      columns: ["workspace_id","feedback_document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","vault_document_id"]
    },{
      foreignKeyName: "grant_outcomes_workspace_id_notice_document_id_fkey"
      columns: ["workspace_id","notice_document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","vault_document_id"]
    },{
      foreignKeyName: "grant_outcomes_workspace_id_submission_id_fkey"
      columns: ["workspace_id","submission_id"]
isOneToOne: false
      referencedRelation: "grant_submissions"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_outcomes_workspace_id_supersedes_id_fkey"
      columns: ["workspace_id","supersedes_id"]
isOneToOne: true
      referencedRelation: "grant_outcomes"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_package_items": {
                  Row: {
                    "accepted_at": string | null,"accepted_by": string | null,"application_id": number,"citation_quote": string | null,"citation_url": string | null,"client_id": number,"created_at": string,"created_by": string | null,"grant_document_id": number | null,"id": number,"kind": string,"profile_item_id": number | null,"request_link_id": number | null,"required": boolean,"source": string,"test_data": boolean,"title": string,"updated_at": string,"waived_by": string | null,"waived_note": string | null,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"application_id": number,"citation_quote"?: string | null,"citation_url"?: string | null,"client_id": number,"created_at"?: string,"created_by"?: string | null,"grant_document_id"?: number | null,"id"?: never,"kind": string,"profile_item_id"?: number | null,"request_link_id"?: number | null,"required": boolean,"source": string,"test_data": boolean,"title": string,"updated_at"?: string,"waived_by"?: string | null,"waived_note"?: string | null,"workspace_id": number
                  }
                  Update: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"application_id"?: number,"citation_quote"?: string | null,"citation_url"?: string | null,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"grant_document_id"?: number | null,"id"?: never,"kind"?: string,"profile_item_id"?: number | null,"request_link_id"?: number | null,"required"?: boolean,"source"?: string,"test_data"?: boolean,"title"?: string,"updated_at"?: string,"waived_by"?: string | null,"waived_note"?: string | null,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_package_items_client_id_request_link_id_fkey"
      columns: ["client_id","request_link_id"]
isOneToOne: false
      referencedRelation: "document_links"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_package_items_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_package_items_profile_item_id_fkey"
      columns: ["profile_item_id"]
isOneToOne: false
      referencedRelation: "grant_profile_items"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_package_items_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_package_items_workspace_id_grant_document_id_fkey"
      columns: ["workspace_id","grant_document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","vault_document_id"]
    }
                  ]
                },"grant_profile_items": {
                  Row: {
                    "award_ids": (number)[],"builds_on": (number)[],"char_end": number | null,"char_start": number | null,"claim_type": string,"confidence": string | null,"created_at": string,"id": number,"n": number | null,"needs_doc_kind": string | null,"needs_fact_key": string | null,"occurrences": number | null,"origin": string,"owner_agency_id": number | null,"page": number | null,"part": string,"position": number,"profile_id": number,"quote": string | null,"search": unknown,"section_id": number | null,"support": string | null,"text": string,"updated_at": string,"value": Json | null
                  }
                  ComputedFields: never
                  Insert: {
                    "award_ids"?: (number)[],"builds_on"?: (number)[],"char_end"?: number | null,"char_start"?: number | null,"claim_type": string,"confidence"?: string | null,"created_at"?: string,"id"?: never,"n"?: number | null,"needs_doc_kind"?: string | null,"needs_fact_key"?: string | null,"occurrences"?: number | null,"origin": string,"owner_agency_id"?: number | null,"page"?: number | null,"part": string,"position": number,"profile_id": number,"quote"?: string | null,"search"?: never,"section_id"?: number | null,"support"?: string | null,"text": string,"updated_at"?: string,"value"?: Json | null
                  }
                  Update: {
                    "award_ids"?: (number)[],"builds_on"?: (number)[],"char_end"?: number | null,"char_start"?: number | null,"claim_type"?: string,"confidence"?: string | null,"created_at"?: string,"id"?: never,"n"?: number | null,"needs_doc_kind"?: string | null,"needs_fact_key"?: string | null,"occurrences"?: number | null,"origin"?: string,"owner_agency_id"?: number | null,"page"?: number | null,"part"?: string,"position"?: number,"profile_id"?: number,"quote"?: string | null,"search"?: never,"section_id"?: number | null,"support"?: string | null,"text"?: string,"updated_at"?: string,"value"?: Json | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_profile_items_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_profile_items_profile_id_fkey"
      columns: ["profile_id"]
isOneToOne: false
      referencedRelation: "grant_funder_profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_profile_items_section_id_fkey"
      columns: ["section_id"]
isOneToOne: false
      referencedRelation: "grant_knowledge_sections"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_profile_reviews": {
                  Row: {
                    "approved_at": string | null,"approved_by": string | null,"changed_at": string | null,"created_at": string,"id": number,"inputs_hash": string,"licence_checked": boolean,"owner_agency_id": number,"profile_id": number,"removed_item_ids": (number)[],"removed_notes": NonNullable<Json>,"reviewed_at": string | null,"reviewed_by": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"changed_at"?: string | null,"created_at"?: string,"id"?: never,"inputs_hash": string,"licence_checked"?: boolean,"owner_agency_id": number,"profile_id": number,"removed_item_ids"?: (number)[],"removed_notes"?: NonNullable<Json>,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"changed_at"?: string | null,"created_at"?: string,"id"?: never,"inputs_hash"?: string,"licence_checked"?: boolean,"owner_agency_id"?: number,"profile_id"?: number,"removed_item_ids"?: (number)[],"removed_notes"?: NonNullable<Json>,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_profile_reviews_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_profile_reviews_profile_id_fkey"
      columns: ["profile_id"]
isOneToOne: false
      referencedRelation: "grant_funder_profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_program_candidates": {
                  Row: {
                    "assigned_to": string | null,"coverage": string | null,"created_at": string,"created_by": string | null,"funder_name": string | null,"id": number,"jurisdiction": string | null,"last_tried_at": string | null,"lead_source": string,"lead_url": string,"note": string | null,"official_url": string | null,"opportunity_id": number | null,"owner_agency_id": number,"status": string,"title": string,"tries": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_to"?: string | null,"coverage"?: string | null,"created_at"?: string,"created_by"?: string | null,"funder_name"?: string | null,"id"?: never,"jurisdiction"?: string | null,"last_tried_at"?: string | null,"lead_source": string,"lead_url": string,"note"?: string | null,"official_url"?: string | null,"opportunity_id"?: number | null,"owner_agency_id": number,"status"?: string,"title": string,"tries"?: number,"updated_at"?: string
                  }
                  Update: {
                    "assigned_to"?: string | null,"coverage"?: string | null,"created_at"?: string,"created_by"?: string | null,"funder_name"?: string | null,"id"?: never,"jurisdiction"?: string | null,"last_tried_at"?: string | null,"lead_source"?: string,"lead_url"?: string,"note"?: string | null,"official_url"?: string | null,"opportunity_id"?: number | null,"owner_agency_id"?: number,"status"?: string,"title"?: string,"tries"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_program_candidates_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_program_candidates_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_program_details": {
                  Row: {
                    "approved_provider_required": string,"coverage": string | null,"created_at": string,"deadline_kind": string,"eligible_expense_types": (string)[],"excluded_expense_types": (string)[],"excluded_quote": string | null,"expense_quote": string | null,"flagged_at": string | null,"flags": (string)[],"funder_id": number | null,"funds_limited": boolean,"funds_quote": string | null,"opportunity_id": number,"owner_agency_id": number | null,"page_status_words": (string)[] | null,"payment_basis": string,"provider_list_url": string | null,"quotes_required": number | null,"reapply_limit": number | null,"retired_at": string | null,"retired_reason": string | null,"updated_at": string,"window_type": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_provider_required"?: string,"coverage"?: string | null,"created_at"?: string,"deadline_kind"?: string,"eligible_expense_types"?: (string)[],"excluded_expense_types"?: (string)[],"excluded_quote"?: string | null,"expense_quote"?: string | null,"flagged_at"?: string | null,"flags"?: (string)[],"funder_id"?: number | null,"funds_limited"?: boolean,"funds_quote"?: string | null,"opportunity_id": number,"owner_agency_id"?: number | null,"page_status_words"?: (string)[] | null,"payment_basis"?: string,"provider_list_url"?: string | null,"quotes_required"?: number | null,"reapply_limit"?: number | null,"retired_at"?: string | null,"retired_reason"?: string | null,"updated_at"?: string,"window_type"?: string
                  }
                  Update: {
                    "approved_provider_required"?: string,"coverage"?: string | null,"created_at"?: string,"deadline_kind"?: string,"eligible_expense_types"?: (string)[],"excluded_expense_types"?: (string)[],"excluded_quote"?: string | null,"expense_quote"?: string | null,"flagged_at"?: string | null,"flags"?: (string)[],"funder_id"?: number | null,"funds_limited"?: boolean,"funds_quote"?: string | null,"opportunity_id"?: number,"owner_agency_id"?: number | null,"page_status_words"?: (string)[] | null,"payment_basis"?: string,"provider_list_url"?: string | null,"quotes_required"?: number | null,"reapply_limit"?: number | null,"retired_at"?: string | null,"retired_reason"?: string | null,"updated_at"?: string,"window_type"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_program_details_funder_id_fkey"
      columns: ["funder_id"]
isOneToOne: false
      referencedRelation: "grant_funders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_program_details_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: true
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_program_details_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_program_verifications": {
                  Row: {
                    "candidate_id": number | null,"contact_note": string | null,"created_at": string,"evidence": NonNullable<Json>,"for_profit_quote": string | null,"for_profit_url": string | null,"id": number,"opportunity_id": number | null,"owner_agency_id": number,"second_reviewed_at": string | null,"second_reviewer": string | null,"status_set": string,"updated_at": string,"verified_at": string,"verified_by": string
                  }
                  ComputedFields: never
                  Insert: {
                    "candidate_id"?: number | null,"contact_note"?: string | null,"created_at"?: string,"evidence"?: NonNullable<Json>,"for_profit_quote"?: string | null,"for_profit_url"?: string | null,"id"?: never,"opportunity_id"?: number | null,"owner_agency_id": number,"second_reviewed_at"?: string | null,"second_reviewer"?: string | null,"status_set": string,"updated_at"?: string,"verified_at"?: string,"verified_by": string
                  }
                  Update: {
                    "candidate_id"?: number | null,"contact_note"?: string | null,"created_at"?: string,"evidence"?: NonNullable<Json>,"for_profit_quote"?: string | null,"for_profit_url"?: string | null,"id"?: never,"opportunity_id"?: number | null,"owner_agency_id"?: number,"second_reviewed_at"?: string | null,"second_reviewer"?: string | null,"status_set"?: string,"updated_at"?: string,"verified_at"?: string,"verified_by"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_program_verifications_candidate_id_fkey"
      columns: ["candidate_id"]
isOneToOne: false
      referencedRelation: "grant_program_candidates"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_program_verifications_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_program_verifications_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_proposal_sections": {
                  Row: {
                    "client_id": number,"created_at": string,"criterion_ref_keys": (string)[],"current_version_id": number | null,"id": number,"limit_kind": string | null,"limit_ref_key": string | null,"limit_value": number | null,"notes_error": string | null,"notes_requested_at": string | null,"notes_requested_by": string | null,"plan_notes": Json | null,"position": number,"proposal_id": number,"required": boolean,"section_key": string,"source_ref_keys": (string)[],"title": string,"updated_at": string,"word_budget": Json | null,"workspace_id": number,"write_error": string | null,"write_error_reason": string | null,"write_requested_at": string | null,"write_requested_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"criterion_ref_keys"?: (string)[],"current_version_id"?: number | null,"id"?: never,"limit_kind"?: string | null,"limit_ref_key"?: string | null,"limit_value"?: number | null,"notes_error"?: string | null,"notes_requested_at"?: string | null,"notes_requested_by"?: string | null,"plan_notes"?: Json | null,"position": number,"proposal_id": number,"required"?: boolean,"section_key": string,"source_ref_keys": (string)[],"title": string,"updated_at"?: string,"word_budget"?: Json | null,"workspace_id": number,"write_error"?: string | null,"write_error_reason"?: string | null,"write_requested_at"?: string | null,"write_requested_by"?: string | null
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"criterion_ref_keys"?: (string)[],"current_version_id"?: number | null,"id"?: never,"limit_kind"?: string | null,"limit_ref_key"?: string | null,"limit_value"?: number | null,"notes_error"?: string | null,"notes_requested_at"?: string | null,"notes_requested_by"?: string | null,"plan_notes"?: Json | null,"position"?: number,"proposal_id"?: number,"required"?: boolean,"section_key"?: string,"source_ref_keys"?: (string)[],"title"?: string,"updated_at"?: string,"word_budget"?: Json | null,"workspace_id"?: number,"write_error"?: string | null,"write_error_reason"?: string | null,"write_requested_at"?: string | null,"write_requested_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_proposal_sections_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_proposal_sections_current_version_fkey"
      columns: ["id","current_version_id"]
isOneToOne: false
      referencedRelation: "grant_section_versions"
      referencedColumns: ["section_id","id"]
    },{
      foreignKeyName: "grant_proposal_sections_workspace_id_proposal_id_fkey"
      columns: ["workspace_id","proposal_id"]
isOneToOne: false
      referencedRelation: "grant_proposals"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_proposals": {
                  Row: {
                    "application_id": number,"client_id": number,"created_at": string,"created_by": string | null,"data_origin": string,"id": number,"input_id": number,"plan_changed_refs": NonNullable<Json>,"plan_confirmed_at": string | null,"plan_confirmed_by": string | null,"plan_hand_checks": NonNullable<Json>,"plan_hash": string | null,"plan_unplaced": NonNullable<Json>,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": number,"client_id": number,"created_at"?: string,"created_by"?: string | null,"data_origin": string,"id"?: never,"input_id": number,"plan_changed_refs"?: NonNullable<Json>,"plan_confirmed_at"?: string | null,"plan_confirmed_by"?: string | null,"plan_hand_checks"?: NonNullable<Json>,"plan_hash"?: string | null,"plan_unplaced"?: NonNullable<Json>,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "application_id"?: number,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"data_origin"?: string,"id"?: never,"input_id"?: number,"plan_changed_refs"?: NonNullable<Json>,"plan_confirmed_at"?: string | null,"plan_confirmed_by"?: string | null,"plan_hand_checks"?: NonNullable<Json>,"plan_hash"?: string | null,"plan_unplaced"?: NonNullable<Json>,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_proposals_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_proposals_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_proposals_workspace_id_input_id_fkey"
      columns: ["workspace_id","input_id"]
isOneToOne: false
      referencedRelation: "grant_writer_inputs"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_requirement_reviews": {
                  Row: {
                    "approved_at": string | null,"approved_by": string | null,"content_hash": string,"created_at": string,"deadline_at": string | null,"deadline_citation": Json | null,"deadline_tz": string | null,"eligibility_text_resolved": boolean,"id": number,"missing_sources": NonNullable<Json>,"no_requirement": NonNullable<Json>,"opportunity_id": number,"outcome": string,"outcome_note": string | null,"owner_agency_id": number,"reviewed_at": string | null,"reviewed_by": string | null,"sentences": NonNullable<Json>,"sources_read": NonNullable<Json>,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"content_hash": string,"created_at"?: string,"deadline_at"?: string | null,"deadline_citation"?: Json | null,"deadline_tz"?: string | null,"eligibility_text_resolved"?: boolean,"id"?: never,"missing_sources"?: NonNullable<Json>,"no_requirement"?: NonNullable<Json>,"opportunity_id": number,"outcome"?: string,"outcome_note"?: string | null,"owner_agency_id": number,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"sentences"?: NonNullable<Json>,"sources_read"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Update: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"content_hash"?: string,"created_at"?: string,"deadline_at"?: string | null,"deadline_citation"?: Json | null,"deadline_tz"?: string | null,"eligibility_text_resolved"?: boolean,"id"?: never,"missing_sources"?: NonNullable<Json>,"no_requirement"?: NonNullable<Json>,"opportunity_id"?: number,"outcome"?: string,"outcome_note"?: string | null,"owner_agency_id"?: number,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"sentences"?: NonNullable<Json>,"sources_read"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_requirement_reviews_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_requirement_reviews_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_requirements": {
                  Row: {
                    "approved_hash": string | null,"citation_section": string | null,"citation_url": string,"created_at": string,"created_by": string | null,"derived_from_hash": string | null,"id": number,"kind": string,"needs_doc_kind": string | null,"needs_fact_key": string | null,"opportunity_id": number,"origin": string,"owner_agency_id": number | null,"profile_item_id": number | null,"requirement_text": string,"review_note": string | null,"review_state": string,"reviewed_at": string | null,"reviewed_by": string | null,"rule": NonNullable<Json>,"severity": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_hash"?: string | null,"citation_section"?: string | null,"citation_url": string,"created_at"?: string,"created_by"?: string | null,"derived_from_hash"?: string | null,"id"?: never,"kind": string,"needs_doc_kind"?: string | null,"needs_fact_key"?: string | null,"opportunity_id": number,"origin": string,"owner_agency_id"?: number | null,"profile_item_id"?: number | null,"requirement_text": string,"review_note"?: string | null,"review_state"?: string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"rule"?: NonNullable<Json>,"severity"?: string,"updated_at"?: string
                  }
                  Update: {
                    "approved_hash"?: string | null,"citation_section"?: string | null,"citation_url"?: string,"created_at"?: string,"created_by"?: string | null,"derived_from_hash"?: string | null,"id"?: never,"kind"?: string,"needs_doc_kind"?: string | null,"needs_fact_key"?: string | null,"opportunity_id"?: number,"origin"?: string,"owner_agency_id"?: number | null,"profile_item_id"?: number | null,"requirement_text"?: string,"review_note"?: string | null,"review_state"?: string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"rule"?: NonNullable<Json>,"severity"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_requirements_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_requirements_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_requirements_profile_item_id_fkey"
      columns: ["profile_item_id"]
isOneToOne: false
      referencedRelation: "grant_profile_items"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_research_cache": {
                  Row: {
                    "cache_key": string,"created_at": string,"hits": number,"id": number,"output": NonNullable<Json>,"research_run_id": number | null,"step": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cache_key": string,"created_at"?: string,"hits"?: number,"id"?: never,"output": NonNullable<Json>,"research_run_id"?: number | null,"step": string,"updated_at"?: string
                  }
                  Update: {
                    "cache_key"?: string,"created_at"?: string,"hits"?: number,"id"?: never,"output"?: NonNullable<Json>,"research_run_id"?: number | null,"step"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_research_cache_research_run_id_fkey"
      columns: ["research_run_id"]
isOneToOne: false
      referencedRelation: "grant_research_runs"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_research_runs": {
                  Row: {
                    "application_id": number | null,"brief_id": number | null,"client_id": number,"cost_microcents": number,"created_at": string,"dropped_unclear": number,"dropped_unsupported": number,"error_code": string | null,"id": number,"input_tokens": number,"model": string | null,"opportunity_id": number | null,"outcome": string,"output_tokens": number,"prompt_version": string,"source_hash": string | null,"step": string,"updated_at": string,"workflow": string,"workspace_id": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id"?: number | null,"brief_id"?: number | null,"client_id": number,"cost_microcents"?: number,"created_at"?: string,"dropped_unclear"?: number,"dropped_unsupported"?: number,"error_code"?: string | null,"id"?: never,"input_tokens"?: number,"model"?: string | null,"opportunity_id"?: number | null,"outcome": string,"output_tokens"?: number,"prompt_version": string,"source_hash"?: string | null,"step": string,"updated_at"?: string,"workflow": string,"workspace_id"?: number | null
                  }
                  Update: {
                    "application_id"?: number | null,"brief_id"?: number | null,"client_id"?: number,"cost_microcents"?: number,"created_at"?: string,"dropped_unclear"?: number,"dropped_unsupported"?: number,"error_code"?: string | null,"id"?: never,"input_tokens"?: number,"model"?: string | null,"opportunity_id"?: number | null,"outcome"?: string,"output_tokens"?: number,"prompt_version"?: string,"source_hash"?: string | null,"step"?: string,"updated_at"?: string,"workflow"?: string,"workspace_id"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_research_runs_application_id_fkey"
      columns: ["application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_research_runs_brief_id_fkey"
      columns: ["workspace_id","brief_id"]
isOneToOne: false
      referencedRelation: "grant_strategy_briefs"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_research_runs_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_research_runs_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_research_runs_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_research_runs_workspace_application_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_retention_assignments": {
                  Row: {
                    "application_id": number | null,"client_id": number,"created_at": string,"event_date": string | null,"id": number,"policy_id": number,"set_by": string | null,"updated_at": string,"vault_document_id": number | null,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id"?: number | null,"client_id": number,"created_at"?: string,"event_date"?: string | null,"id"?: never,"policy_id": number,"set_by"?: string | null,"updated_at"?: string,"vault_document_id"?: number | null,"workspace_id": number
                  }
                  Update: {
                    "application_id"?: number | null,"client_id"?: number,"created_at"?: string,"event_date"?: string | null,"id"?: never,"policy_id"?: number,"set_by"?: string | null,"updated_at"?: string,"vault_document_id"?: number | null,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_retention_assignments_application_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_retention_assignments_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_retention_assignments_policy_id_fkey"
      columns: ["policy_id"]
isOneToOne: false
      referencedRelation: "grant_retention_policies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_retention_assignments_workspace_id_vault_document_id_fkey"
      columns: ["workspace_id","vault_document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","vault_document_id"]
    }
                  ]
                },"grant_retention_policies": {
                  Row: {
                    "active": boolean,"applies_kind": string | null,"applies_stage": string | null,"applies_to": string,"approved_at": string | null,"approved_by": string | null,"basis": string,"citation": string | null,"citation_url": string | null,"created_at": string,"created_by": string | null,"id": number,"name": string,"owner_agency_id": number,"period_months": number,"starts_on_event": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"applies_kind"?: string | null,"applies_stage"?: string | null,"applies_to"?: string,"approved_at"?: string | null,"approved_by"?: string | null,"basis": string,"citation"?: string | null,"citation_url"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: never,"name": string,"owner_agency_id": number,"period_months": number,"starts_on_event": string,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"applies_kind"?: string | null,"applies_stage"?: string | null,"applies_to"?: string,"approved_at"?: string | null,"approved_by"?: string | null,"basis"?: string,"citation"?: string | null,"citation_url"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: never,"name"?: string,"owner_agency_id"?: number,"period_months"?: number,"starts_on_event"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_retention_policies_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_review_criteria": {
                  Row: {
                    "client_id": number,"created_at": string,"criterion_ref_key": string | null,"id": number,"level": string | null,"points": number | null,"reason": string | null,"review_id": number,"run_id": number | null,"section_id": number | null,"updated_at": string,"weight_points": number | null,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"criterion_ref_key"?: string | null,"id"?: never,"level"?: string | null,"points"?: number | null,"reason"?: string | null,"review_id": number,"run_id"?: number | null,"section_id"?: number | null,"updated_at"?: string,"weight_points"?: number | null,"workspace_id": number
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"criterion_ref_key"?: string | null,"id"?: never,"level"?: string | null,"points"?: number | null,"reason"?: string | null,"review_id"?: number,"run_id"?: number | null,"section_id"?: number | null,"updated_at"?: string,"weight_points"?: number | null,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_review_criteria_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_review_criteria_workspace_id_review_id_fkey"
      columns: ["workspace_id","review_id"]
isOneToOne: false
      referencedRelation: "grant_reviews"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_review_criteria_workspace_id_run_id_fkey"
      columns: ["workspace_id","run_id"]
isOneToOne: false
      referencedRelation: "grant_writing_runs"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_review_criteria_workspace_id_section_id_fkey"
      columns: ["workspace_id","section_id"]
isOneToOne: false
      referencedRelation: "grant_proposal_sections"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_review_findings": {
                  Row: {
                    "advice": string,"client_id": number,"code_rule": string | null,"created_at": string,"criterion_ref_key": string | null,"evidence_ref_keys": (string)[],"fixed_version_id": number | null,"id": number,"kind": string,"origin": string,"review_id": number,"run_id": number | null,"section_id": number | null,"sentence_ids": (number)[],"severity": string,"status": string,"status_at": string | null,"status_by": string | null,"status_note": string | null,"suggested_text": string | null,"text": string,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "advice": string,"client_id": number,"code_rule"?: string | null,"created_at"?: string,"criterion_ref_key"?: string | null,"evidence_ref_keys"?: (string)[],"fixed_version_id"?: number | null,"id"?: never,"kind": string,"origin": string,"review_id": number,"run_id"?: number | null,"section_id"?: number | null,"sentence_ids"?: (number)[],"severity": string,"status"?: string,"status_at"?: string | null,"status_by"?: string | null,"status_note"?: string | null,"suggested_text"?: string | null,"text": string,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "advice"?: string,"client_id"?: number,"code_rule"?: string | null,"created_at"?: string,"criterion_ref_key"?: string | null,"evidence_ref_keys"?: (string)[],"fixed_version_id"?: number | null,"id"?: never,"kind"?: string,"origin"?: string,"review_id"?: number,"run_id"?: number | null,"section_id"?: number | null,"sentence_ids"?: (number)[],"severity"?: string,"status"?: string,"status_at"?: string | null,"status_by"?: string | null,"status_note"?: string | null,"suggested_text"?: string | null,"text"?: string,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_review_findings_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_review_findings_section_id_fixed_version_id_fkey"
      columns: ["section_id","fixed_version_id"]
isOneToOne: false
      referencedRelation: "grant_section_versions"
      referencedColumns: ["section_id","id"]
    },{
      foreignKeyName: "grant_review_findings_workspace_id_review_id_fkey"
      columns: ["workspace_id","review_id"]
isOneToOne: false
      referencedRelation: "grant_reviews"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_review_findings_workspace_id_run_id_fkey"
      columns: ["workspace_id","run_id"]
isOneToOne: false
      referencedRelation: "grant_writing_runs"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_review_findings_workspace_id_section_id_fkey"
      columns: ["workspace_id","section_id"]
isOneToOne: false
      referencedRelation: "grant_proposal_sections"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_reviews": {
                  Row: {
                    "client_id": number,"created_at": string,"done_at": string | null,"error": string | null,"id": number,"input_id": number,"not_judged_points": number | null,"open_critical_major": number | null,"plan_hash": string | null,"points": number | null,"points_possible": number | null,"proposal_id": number,"requested_by": string | null,"round_no": number,"scope": string,"status": string,"updated_at": string,"version_ids": (number)[],"versions_hash": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"done_at"?: string | null,"error"?: string | null,"id"?: never,"input_id": number,"not_judged_points"?: number | null,"open_critical_major"?: number | null,"plan_hash"?: string | null,"points"?: number | null,"points_possible"?: number | null,"proposal_id": number,"requested_by"?: string | null,"round_no": number,"scope": string,"status"?: string,"updated_at"?: string,"version_ids": (number)[],"versions_hash": string,"workspace_id": number
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"done_at"?: string | null,"error"?: string | null,"id"?: never,"input_id"?: number,"not_judged_points"?: number | null,"open_critical_major"?: number | null,"plan_hash"?: string | null,"points"?: number | null,"points_possible"?: number | null,"proposal_id"?: number,"requested_by"?: string | null,"round_no"?: number,"scope"?: string,"status"?: string,"updated_at"?: string,"version_ids"?: (number)[],"versions_hash"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_reviews_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_reviews_workspace_id_input_id_fkey"
      columns: ["workspace_id","input_id"]
isOneToOne: false
      referencedRelation: "grant_writer_inputs"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_reviews_workspace_id_proposal_id_fkey"
      columns: ["workspace_id","proposal_id"]
isOneToOne: false
      referencedRelation: "grant_proposals"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_section_cites": {
                  Row: {
                    "budget_line_id": number | null,"client_id": number,"created_at": string,"id": number,"input_id": number,"ref_key": string | null,"sentence_id": number,"updated_at": string,"version_id": number,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "budget_line_id"?: number | null,"client_id": number,"created_at"?: string,"id"?: never,"input_id": number,"ref_key"?: string | null,"sentence_id": number,"updated_at"?: string,"version_id": number,"workspace_id": number
                  }
                  Update: {
                    "budget_line_id"?: number | null,"client_id"?: number,"created_at"?: string,"id"?: never,"input_id"?: number,"ref_key"?: string | null,"sentence_id"?: number,"updated_at"?: string,"version_id"?: number,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_section_cites_budget_line_fkey"
      columns: ["workspace_id","budget_line_id"]
isOneToOne: false
      referencedRelation: "grant_budget_lines"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_section_cites_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_section_cites_input_id_ref_key_fkey"
      columns: ["input_id","ref_key"]
isOneToOne: false
      referencedRelation: "grant_writer_refs"
      referencedColumns: ["input_id","ref_key"]
    },{
      foreignKeyName: "grant_section_cites_workspace_id_input_id_fkey"
      columns: ["workspace_id","input_id"]
isOneToOne: false
      referencedRelation: "grant_writer_inputs"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_section_cites_workspace_id_version_id_input_id_fkey"
      columns: ["workspace_id","version_id","input_id"]
isOneToOne: false
      referencedRelation: "grant_section_versions"
      referencedColumns: ["workspace_id","id","input_id"]
    }
                  ]
                },"grant_section_versions": {
                  Row: {
                    "action": string,"ai_derived": boolean,"author_kind": string,"body": NonNullable<Json>,"body_hash": string,"char_count": number,"client_id": number,"created_at": string,"created_by": string | null,"dropped": number,"flags": NonNullable<Json>,"id": number,"input_id": number,"over_limit": boolean,"parent_version_id": number | null,"run_id": number | null,"section_id": number,"updated_at": string,"version_no": number,"word_count": number,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"ai_derived": boolean,"author_kind": string,"body": NonNullable<Json>,"body_hash": string,"char_count": number,"client_id": number,"created_at"?: string,"created_by"?: string | null,"dropped"?: number,"flags"?: NonNullable<Json>,"id"?: never,"input_id": number,"over_limit"?: boolean,"parent_version_id"?: number | null,"run_id"?: number | null,"section_id": number,"updated_at"?: string,"version_no": number,"word_count": number,"workspace_id": number
                  }
                  Update: {
                    "action"?: string,"ai_derived"?: boolean,"author_kind"?: string,"body"?: NonNullable<Json>,"body_hash"?: string,"char_count"?: number,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"dropped"?: number,"flags"?: NonNullable<Json>,"id"?: never,"input_id"?: number,"over_limit"?: boolean,"parent_version_id"?: number | null,"run_id"?: number | null,"section_id"?: number,"updated_at"?: string,"version_no"?: number,"word_count"?: number,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_section_versions_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_section_versions_section_id_parent_version_id_fkey"
      columns: ["section_id","parent_version_id"]
isOneToOne: false
      referencedRelation: "grant_section_versions"
      referencedColumns: ["section_id","id"]
    },{
      foreignKeyName: "grant_section_versions_workspace_id_input_id_fkey"
      columns: ["workspace_id","input_id"]
isOneToOne: false
      referencedRelation: "grant_writer_inputs"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_section_versions_workspace_id_run_id_fkey"
      columns: ["workspace_id","run_id"]
isOneToOne: false
      referencedRelation: "grant_writing_runs"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_section_versions_workspace_id_section_id_fkey"
      columns: ["workspace_id","section_id"]
isOneToOne: false
      referencedRelation: "grant_proposal_sections"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_service_disclosures": {
                  Row: {
                    "client_id": number,"client_person_name": string,"created_at": string,"disclosure_version": number,"evidence_document_id": number | null,"id": number,"opportunity_id": number,"owner_agency_id": number | null,"recorded_by": string | null,"review_note": string | null,"second_reviewed_at": string | null,"second_reviewer": string | null,"told_at": string,"told_how": string,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"client_person_name": string,"created_at"?: string,"disclosure_version": number,"evidence_document_id"?: number | null,"id"?: never,"opportunity_id": number,"owner_agency_id"?: number | null,"recorded_by"?: string | null,"review_note"?: string | null,"second_reviewed_at"?: string | null,"second_reviewer"?: string | null,"told_at": string,"told_how": string,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "client_id"?: number,"client_person_name"?: string,"created_at"?: string,"disclosure_version"?: number,"evidence_document_id"?: number | null,"id"?: never,"opportunity_id"?: number,"owner_agency_id"?: number | null,"recorded_by"?: string | null,"review_note"?: string | null,"second_reviewed_at"?: string | null,"second_reviewer"?: string | null,"told_at"?: string,"told_how"?: string,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_service_disclosures_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_service_disclosures_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_service_disclosures_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_service_disclosures_workspace_id_evidence_document_i_fkey"
      columns: ["workspace_id","evidence_document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_settings": {
                  Row: {
                    "agency_id": number,"coverage_states": (string)[],"created_at": string,"service_expense_types": (string)[],"unscanned_policy": string,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "agency_id": number,"coverage_states"?: (string)[],"created_at"?: string,"service_expense_types"?: (string)[],"unscanned_policy"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "agency_id"?: number,"coverage_states"?: (string)[],"created_at"?: string,"service_expense_types"?: (string)[],"unscanned_policy"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_settings_agency_id_fkey"
      columns: ["agency_id"]
isOneToOne: true
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_source_checks": {
                  Row: {
                    "changed": boolean,"content_hash": string | null,"created_at": string,"error_code": string | null,"fetched_at": string,"final_url": string | null,"flags": (string)[],"http_status": number | null,"id": number,"updated_at": string,"watched_page_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "changed"?: boolean,"content_hash"?: string | null,"created_at"?: string,"error_code"?: string | null,"fetched_at"?: string,"final_url"?: string | null,"flags"?: (string)[],"http_status"?: number | null,"id"?: never,"updated_at"?: string,"watched_page_id": number
                  }
                  Update: {
                    "changed"?: boolean,"content_hash"?: string | null,"created_at"?: string,"error_code"?: string | null,"fetched_at"?: string,"final_url"?: string | null,"flags"?: (string)[],"http_status"?: number | null,"id"?: never,"updated_at"?: string,"watched_page_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_source_checks_watched_page_id_fkey"
      columns: ["watched_page_id"]
isOneToOne: false
      referencedRelation: "grant_watched_pages"
      referencedColumns: ["id"]
    }
                  ]
                },"grant_sources": {
                  Row: {
                    "allowed_hosts": (string)[] | null,"approved_at": string | null,"approved_by": string | null,"automation": string | null,"backend": string | null,"check_interval_hours": number | null,"coverage": string | null,"created_at": string,"created_by": string | null,"default_close_citation_url": string | null,"default_close_time": string | null,"default_close_tz": string | null,"home_url": string | null,"jurisdiction": string | null,"key": string,"last_attempt_at": string | null,"last_error_code": string | null,"last_run_skipped": number | null,"last_run_started_at": string | null,"last_success_at": string | null,"license_note": string | null,"name": string,"needs_key": boolean,"records": number,"retrieval": string,"status": string,"status_reason": string | null,"terms_reviewed_at": string | null,"terms_url": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "allowed_hosts"?: (string)[] | null,"approved_at"?: string | null,"approved_by"?: string | null,"automation"?: string | null,"backend"?: string | null,"check_interval_hours"?: number | null,"coverage"?: string | null,"created_at"?: string,"created_by"?: string | null,"default_close_citation_url"?: string | null,"default_close_time"?: string | null,"default_close_tz"?: string | null,"home_url"?: string | null,"jurisdiction"?: string | null,"key": string,"last_attempt_at"?: string | null,"last_error_code"?: string | null,"last_run_skipped"?: number | null,"last_run_started_at"?: string | null,"last_success_at"?: string | null,"license_note"?: string | null,"name": string,"needs_key"?: boolean,"records"?: number,"retrieval": string,"status"?: string,"status_reason"?: string | null,"terms_reviewed_at"?: string | null,"terms_url"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "allowed_hosts"?: (string)[] | null,"approved_at"?: string | null,"approved_by"?: string | null,"automation"?: string | null,"backend"?: string | null,"check_interval_hours"?: number | null,"coverage"?: string | null,"created_at"?: string,"created_by"?: string | null,"default_close_citation_url"?: string | null,"default_close_time"?: string | null,"default_close_tz"?: string | null,"home_url"?: string | null,"jurisdiction"?: string | null,"key"?: string,"last_attempt_at"?: string | null,"last_error_code"?: string | null,"last_run_skipped"?: number | null,"last_run_started_at"?: string | null,"last_success_at"?: string | null,"license_note"?: string | null,"name"?: string,"needs_key"?: boolean,"records"?: number,"retrieval"?: string,"status"?: string,"status_reason"?: string | null,"terms_reviewed_at"?: string | null,"terms_url"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"grant_step_signoffs": {
                  Row: {
                    "application_id": number,"client_id": number,"created_at": string,"id": number,"kind": string,"note": string,"person_name": string,"person_role": string,"points_acknowledged": NonNullable<Json>,"recorded_at": string,"recorded_by": string | null,"step_key": string,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": number,"client_id": number,"created_at"?: string,"id"?: never,"kind": string,"note": string,"person_name": string,"person_role": string,"points_acknowledged"?: NonNullable<Json>,"recorded_at"?: string,"recorded_by"?: string | null,"step_key": string,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "application_id"?: number,"client_id"?: number,"created_at"?: string,"id"?: never,"kind"?: string,"note"?: string,"person_name"?: string,"person_role"?: string,"points_acknowledged"?: NonNullable<Json>,"recorded_at"?: string,"recorded_by"?: string | null,"step_key"?: string,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_step_signoffs_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_step_signoffs_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_strategy_briefs": {
                  Row: {
                    "ai_rule": Json | null,"application_id": number,"approved_at": string | null,"approved_by": string | null,"awards_used": NonNullable<Json>,"built_at": string | null,"client_id": number,"created_at": string,"draft_claims": NonNullable<Json>,"dropped": number,"eligibility_check_id": number | null,"facts_used": NonNullable<Json>,"fail_code": string | null,"id": number,"inputs_hash": string | null,"missing_keys": (string)[],"opportunity_hash": string | null,"opportunity_id": number,"professional_points": NonNullable<Json>,"professional_review": string | null,"profile_id": number | null,"profile_inputs_hash": string | null,"prompt_version": string | null,"recommendation": string | null,"recommendation_cap": string | null,"recommendation_note": string | null,"recommendation_proposed": string | null,"requested_by": string | null,"research_run_id": number | null,"schema_version": string | null,"section_notes": NonNullable<Json>,"stale_reason": string | null,"status": string,"submitted_at": string | null,"submitted_by": string | null,"test_data": boolean,"updated_at": string,"version": number,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_rule"?: Json | null,"application_id": number,"approved_at"?: string | null,"approved_by"?: string | null,"awards_used"?: NonNullable<Json>,"built_at"?: string | null,"client_id": number,"created_at"?: string,"draft_claims"?: NonNullable<Json>,"dropped"?: number,"eligibility_check_id"?: number | null,"facts_used"?: NonNullable<Json>,"fail_code"?: string | null,"id"?: never,"inputs_hash"?: string | null,"missing_keys"?: (string)[],"opportunity_hash"?: string | null,"opportunity_id": number,"professional_points"?: NonNullable<Json>,"professional_review"?: string | null,"profile_id"?: number | null,"profile_inputs_hash"?: string | null,"prompt_version"?: string | null,"recommendation"?: string | null,"recommendation_cap"?: string | null,"recommendation_note"?: string | null,"recommendation_proposed"?: string | null,"requested_by"?: string | null,"research_run_id"?: number | null,"schema_version"?: string | null,"section_notes"?: NonNullable<Json>,"stale_reason"?: string | null,"status"?: string,"submitted_at"?: string | null,"submitted_by"?: string | null,"test_data"?: boolean,"updated_at"?: string,"version": number,"workspace_id": number
                  }
                  Update: {
                    "ai_rule"?: Json | null,"application_id"?: number,"approved_at"?: string | null,"approved_by"?: string | null,"awards_used"?: NonNullable<Json>,"built_at"?: string | null,"client_id"?: number,"created_at"?: string,"draft_claims"?: NonNullable<Json>,"dropped"?: number,"eligibility_check_id"?: number | null,"facts_used"?: NonNullable<Json>,"fail_code"?: string | null,"id"?: never,"inputs_hash"?: string | null,"missing_keys"?: (string)[],"opportunity_hash"?: string | null,"opportunity_id"?: number,"professional_points"?: NonNullable<Json>,"professional_review"?: string | null,"profile_id"?: number | null,"profile_inputs_hash"?: string | null,"prompt_version"?: string | null,"recommendation"?: string | null,"recommendation_cap"?: string | null,"recommendation_note"?: string | null,"recommendation_proposed"?: string | null,"requested_by"?: string | null,"research_run_id"?: number | null,"schema_version"?: string | null,"section_notes"?: NonNullable<Json>,"stale_reason"?: string | null,"status"?: string,"submitted_at"?: string | null,"submitted_by"?: string | null,"test_data"?: boolean,"updated_at"?: string,"version"?: number,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_strategy_briefs_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_strategy_briefs_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_strategy_briefs_profile_id_fkey"
      columns: ["profile_id"]
isOneToOne: false
      referencedRelation: "grant_funder_profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_strategy_briefs_research_run_id_fkey"
      columns: ["workspace_id","research_run_id"]
isOneToOne: false
      referencedRelation: "grant_research_runs"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_strategy_briefs_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_strategy_briefs_workspace_id_eligibility_check_id_fkey"
      columns: ["workspace_id","eligibility_check_id"]
isOneToOne: false
      referencedRelation: "grant_eligibility_checks"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_submissions": {
                  Row: {
                    "application_id": number,"approval_id": number,"channel": string,"client_id": number,"confirmation_document_id": number | null,"confirmation_number": string | null,"created_at": string,"deadline_at": string | null,"deadline_day_end": boolean,"deadline_tz": string | null,"id": number,"note": string | null,"on_time": boolean | null,"recorded_at": string,"recorded_by": string | null,"requested_cents": number | null,"submitted_at": string,"submitted_by_name": string,"submitted_by_party": string,"submitted_tz": string,"supersedes_id": number | null,"test_data": boolean,"updated_at": string,"version_id": number,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": number,"approval_id": number,"channel": string,"client_id": number,"confirmation_document_id"?: number | null,"confirmation_number"?: string | null,"created_at"?: string,"deadline_at"?: string | null,"deadline_day_end"?: boolean,"deadline_tz"?: string | null,"id"?: never,"note"?: string | null,"on_time"?: never,"recorded_at"?: string,"recorded_by"?: string | null,"requested_cents"?: number | null,"submitted_at": string,"submitted_by_name": string,"submitted_by_party"?: string,"submitted_tz": string,"supersedes_id"?: number | null,"test_data": boolean,"updated_at"?: string,"version_id": number,"workspace_id": number
                  }
                  Update: {
                    "application_id"?: number,"approval_id"?: number,"channel"?: string,"client_id"?: number,"confirmation_document_id"?: number | null,"confirmation_number"?: string | null,"created_at"?: string,"deadline_at"?: string | null,"deadline_day_end"?: boolean,"deadline_tz"?: string | null,"id"?: never,"note"?: string | null,"on_time"?: never,"recorded_at"?: string,"recorded_by"?: string | null,"requested_cents"?: number | null,"submitted_at"?: string,"submitted_by_name"?: string,"submitted_by_party"?: string,"submitted_tz"?: string,"supersedes_id"?: number | null,"test_data"?: boolean,"updated_at"?: string,"version_id"?: number,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_submissions_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_submissions_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_submissions_workspace_id_approval_id_fkey"
      columns: ["workspace_id","approval_id"]
isOneToOne: false
      referencedRelation: "grant_client_approvals"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_submissions_workspace_id_confirmation_document_id_fkey"
      columns: ["workspace_id","confirmation_document_id"]
isOneToOne: false
      referencedRelation: "grant_documents"
      referencedColumns: ["workspace_id","vault_document_id"]
    },{
      foreignKeyName: "grant_submissions_workspace_id_supersedes_id_fkey"
      columns: ["workspace_id","supersedes_id"]
isOneToOne: true
      referencedRelation: "grant_submissions"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_submissions_workspace_id_version_id_fkey"
      columns: ["workspace_id","version_id"]
isOneToOne: false
      referencedRelation: "grant_application_versions"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_watched_pages": {
                  Row: {
                    "active": boolean,"consecutive_failures": number,"created_at": string,"created_by": string | null,"id": number,"interval_hours": number,"last_amounts_hash": string | null,"last_checked_at": string | null,"last_dates_hash": string | null,"last_hash": string | null,"last_status": number | null,"last_status_words": (string)[] | null,"next_check_at": string,"opportunity_id": number | null,"owner_agency_id": number | null,"robots_hold_until": string | null,"robots_status": string,"source_key": string,"updated_at": string,"url": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"consecutive_failures"?: number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"interval_hours"?: number,"last_amounts_hash"?: string | null,"last_checked_at"?: string | null,"last_dates_hash"?: string | null,"last_hash"?: string | null,"last_status"?: number | null,"last_status_words"?: (string)[] | null,"next_check_at"?: string,"opportunity_id"?: number | null,"owner_agency_id"?: number | null,"robots_hold_until"?: string | null,"robots_status"?: string,"source_key": string,"updated_at"?: string,"url": string
                  }
                  Update: {
                    "active"?: boolean,"consecutive_failures"?: number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"interval_hours"?: number,"last_amounts_hash"?: string | null,"last_checked_at"?: string | null,"last_dates_hash"?: string | null,"last_hash"?: string | null,"last_status"?: number | null,"last_status_words"?: (string)[] | null,"next_check_at"?: string,"opportunity_id"?: number | null,"owner_agency_id"?: number | null,"robots_hold_until"?: string | null,"robots_status"?: string,"source_key"?: string,"updated_at"?: string,"url"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_watched_pages_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "grant_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_watched_pages_owner_agency_id_fkey"
      columns: ["owner_agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_watched_pages_source_key_fkey"
      columns: ["source_key"]
isOneToOne: false
      referencedRelation: "grant_sources"
      referencedColumns: ["key"]
    }
                  ]
                },"grant_workspace_staff": {
                  Row: {
                    "assigned_by": string | null,"client_id": number,"created_at": string,"id": number,"updated_at": string,"user_id": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_by"?: string | null,"client_id": number,"created_at"?: string,"id"?: never,"updated_at"?: string,"user_id": string,"workspace_id": number
                  }
                  Update: {
                    "assigned_by"?: string | null,"client_id"?: number,"created_at"?: string,"id"?: never,"updated_at"?: string,"user_id"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_workspace_staff_client_id_user_id_fkey"
      columns: ["client_id","user_id"]
isOneToOne: false
      referencedRelation: "client_assignments"
      referencedColumns: ["client_id","user_id"]
    },{
      foreignKeyName: "grant_workspace_staff_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"grant_workspaces": {
                  Row: {
                    "archived_at": string | null,"client_id": number,"company_id": number,"created_at": string,"created_by": string | null,"id": number,"primary_contact_id": number | null,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"client_id": number,"company_id": number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"primary_contact_id"?: number | null,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "archived_at"?: string | null,"client_id"?: number,"company_id"?: number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"primary_contact_id"?: number | null,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_workspaces_client_id_company_id_fkey"
      columns: ["client_id","company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_workspaces_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grant_workspaces_client_id_primary_contact_id_fkey"
      columns: ["client_id","primary_contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"grant_writer_inputs": {
                  Row: {
                    "ai_rule": string,"ai_rule_id": number | null,"ai_scope": string,"application_id": number,"client_id": number,"contract_version": string,"created_at": string,"data_origin": string,"id": number,"origin": string,"packet": NonNullable<Json>,"packet_hash": string,"superseded_at": string | null,"superseded_by": number | null,"taken_at": string,"taken_by": string | null,"updated_at": string,"versions": NonNullable<Json>,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_rule": string,"ai_rule_id"?: number | null,"ai_scope": string,"application_id": number,"client_id": number,"contract_version": string,"created_at"?: string,"data_origin": string,"id"?: never,"origin": string,"packet": NonNullable<Json>,"packet_hash": string,"superseded_at"?: string | null,"superseded_by"?: number | null,"taken_at"?: string,"taken_by"?: string | null,"updated_at"?: string,"versions": NonNullable<Json>,"workspace_id": number
                  }
                  Update: {
                    "ai_rule"?: string,"ai_rule_id"?: number | null,"ai_scope"?: string,"application_id"?: number,"client_id"?: number,"contract_version"?: string,"created_at"?: string,"data_origin"?: string,"id"?: never,"origin"?: string,"packet"?: NonNullable<Json>,"packet_hash"?: string,"superseded_at"?: string | null,"superseded_by"?: number | null,"taken_at"?: string,"taken_by"?: string | null,"updated_at"?: string,"versions"?: NonNullable<Json>,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_writer_inputs_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_writer_inputs_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_writer_inputs_workspace_id_superseded_by_fkey"
      columns: ["workspace_id","superseded_by"]
isOneToOne: false
      referencedRelation: "grant_writer_inputs"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_writer_refs": {
                  Row: {
                    "claim_type": string,"client_id": number,"created_at": string,"id": number,"input_id": number,"kind": string,"label": string,"ref_key": string,"text": string,"text_hash": string,"updated_at": string,"usable_for": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "claim_type": string,"client_id": number,"created_at"?: string,"id"?: never,"input_id": number,"kind": string,"label": string,"ref_key": string,"text": string,"text_hash": string,"updated_at"?: string,"usable_for": string,"workspace_id": number
                  }
                  Update: {
                    "claim_type"?: string,"client_id"?: number,"created_at"?: string,"id"?: never,"input_id"?: number,"kind"?: string,"label"?: string,"ref_key"?: string,"text"?: string,"text_hash"?: string,"updated_at"?: string,"usable_for"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_writer_refs_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_writer_refs_workspace_id_input_id_fkey"
      columns: ["workspace_id","input_id"]
isOneToOne: false
      referencedRelation: "grant_writer_inputs"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_writer_requests": {
                  Row: {
                    "answered_note": string | null,"client_id": number,"created_at": string,"created_by": string | null,"id": number,"needed_doc_kind": string | null,"needed_fact_key": string | null,"needed_other": string | null,"proposal_id": number,"question": string,"section_id": number | null,"status": string,"updated_at": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "answered_note"?: string | null,"client_id": number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"needed_doc_kind"?: string | null,"needed_fact_key"?: string | null,"needed_other"?: string | null,"proposal_id": number,"question": string,"section_id"?: number | null,"status"?: string,"updated_at"?: string,"workspace_id": number
                  }
                  Update: {
                    "answered_note"?: string | null,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"needed_doc_kind"?: string | null,"needed_fact_key"?: string | null,"needed_other"?: string | null,"proposal_id"?: number,"question"?: string,"section_id"?: number | null,"status"?: string,"updated_at"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_writer_requests_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_writer_requests_workspace_id_proposal_id_fkey"
      columns: ["workspace_id","proposal_id"]
isOneToOne: false
      referencedRelation: "grant_proposals"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_writer_requests_workspace_id_section_id_fkey"
      columns: ["workspace_id","section_id"]
isOneToOne: false
      referencedRelation: "grant_proposal_sections"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_writer_signoffs": {
                  Row: {
                    "budget_confirmed_at": string | null,"budget_id": number | null,"client_id": number,"covers": NonNullable<Json>,"created_at": string,"id": number,"kind": string,"note": string,"person_name": string,"person_role": string,"plan_hash": string | null,"proposal_id": number,"recorded_at": string,"recorded_by": string | null,"updated_at": string,"versions_hash": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "budget_confirmed_at"?: string | null,"budget_id"?: number | null,"client_id": number,"covers"?: NonNullable<Json>,"created_at"?: string,"id"?: never,"kind": string,"note": string,"person_name": string,"person_role": string,"plan_hash"?: string | null,"proposal_id": number,"recorded_at"?: string,"recorded_by"?: string | null,"updated_at"?: string,"versions_hash": string,"workspace_id": number
                  }
                  Update: {
                    "budget_confirmed_at"?: string | null,"budget_id"?: number | null,"client_id"?: number,"covers"?: NonNullable<Json>,"created_at"?: string,"id"?: never,"kind"?: string,"note"?: string,"person_name"?: string,"person_role"?: string,"plan_hash"?: string | null,"proposal_id"?: number,"recorded_at"?: string,"recorded_by"?: string | null,"updated_at"?: string,"versions_hash"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_writer_signoffs_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_writer_signoffs_workspace_id_budget_id_fkey"
      columns: ["workspace_id","budget_id"]
isOneToOne: false
      referencedRelation: "grant_budgets"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_writer_signoffs_workspace_id_proposal_id_fkey"
      columns: ["workspace_id","proposal_id"]
isOneToOne: false
      referencedRelation: "grant_proposals"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"grant_writing_runs": {
                  Row: {
                    "application_id": number | null,"client_id": number,"cost_microcents": number,"created_at": string,"criterion_ref_key": string | null,"dropped": number,"error_code": string | null,"error_message": string | null,"error_type": string | null,"id": number,"input_tokens": number,"model": string | null,"outcome": string,"output_tokens": number,"prompt_version": string | null,"proposal_id": number | null,"review_id": number | null,"section_id": number | null,"updated_at": string,"workflow": string,"workspace_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id"?: number | null,"client_id": number,"cost_microcents"?: number,"created_at"?: string,"criterion_ref_key"?: string | null,"dropped"?: number,"error_code"?: string | null,"error_message"?: string | null,"error_type"?: string | null,"id"?: never,"input_tokens"?: number,"model"?: string | null,"outcome": string,"output_tokens"?: number,"prompt_version"?: string | null,"proposal_id"?: number | null,"review_id"?: number | null,"section_id"?: number | null,"updated_at"?: string,"workflow": string,"workspace_id": number
                  }
                  Update: {
                    "application_id"?: number | null,"client_id"?: number,"cost_microcents"?: number,"created_at"?: string,"criterion_ref_key"?: string | null,"dropped"?: number,"error_code"?: string | null,"error_message"?: string | null,"error_type"?: string | null,"id"?: never,"input_tokens"?: number,"model"?: string | null,"outcome"?: string,"output_tokens"?: number,"prompt_version"?: string | null,"proposal_id"?: number | null,"review_id"?: number | null,"section_id"?: number | null,"updated_at"?: string,"workflow"?: string,"workspace_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "grant_writing_runs_client_id_workspace_id_fkey"
      columns: ["client_id","workspace_id"]
isOneToOne: false
      referencedRelation: "grant_workspaces"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "grant_writing_runs_proposal_fkey"
      columns: ["workspace_id","proposal_id"]
isOneToOne: false
      referencedRelation: "grant_proposals"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_writing_runs_review_fkey"
      columns: ["workspace_id","review_id"]
isOneToOne: false
      referencedRelation: "grant_reviews"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_writing_runs_section_fkey"
      columns: ["workspace_id","section_id"]
isOneToOne: false
      referencedRelation: "grant_proposal_sections"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "grant_writing_runs_workspace_id_application_id_fkey"
      columns: ["workspace_id","application_id"]
isOneToOne: false
      referencedRelation: "grant_applications"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"health_problems": {
                  Row: {
                    "alerted_at": string | null,"created_at": string,"id": number,"key": string,"opened_at": string,"resolved_at": string | null,"seen_at": string,"todo": string,"updated_at": string,"words": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alerted_at"?: string | null,"created_at"?: string,"id"?: never,"key": string,"opened_at"?: string,"resolved_at"?: string | null,"seen_at"?: string,"todo": string,"updated_at"?: string,"words": string
                  }
                  Update: {
                    "alerted_at"?: string | null,"created_at"?: string,"id"?: never,"key"?: string,"opened_at"?: string,"resolved_at"?: string | null,"seen_at"?: string,"todo"?: string,"updated_at"?: string,"words"?: string
                  }
                  Relationships: [
                    
                  ]
                },"invoice_items": {
                  Row: {
                    "client_id": number,"created_at": string,"id": number,"name": string,"taxable": boolean,"unit_cents": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"id"?: never,"name": string,"taxable"?: boolean,"unit_cents": number,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"id"?: never,"name"?: string,"taxable"?: boolean,"unit_cents"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "invoice_items_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"invoices": {
                  Row: {
                    "amount_paid_cents": number,"booking_appointment_id": number | null,"card_unusable_at": string | null,"claim_request_id": string | null,"claim_until": string | null,"client_id": number,"contact_id": number | null,"coupon_cents": number,"coupon_code": string | null,"coupon_id": number | null,"created_at": string,"created_by": string | null,"currency": string,"deal_fee_id": number | null,"decided_at": string | null,"decline_reason": string | null,"deposit": boolean,"description": string | null,"discount": Json | null,"discount_cents": number,"due_on": string | null,"estimate_id": number | null,"expires_on": string | null,"hosted_url": string | null,"id": number,"installment_of": number | null,"installment_seq": number | null,"kind": string,"last_viewed_at": string | null,"late_fee_seq": number | null,"lines": NonNullable<Json>,"link_issued_at": string | null,"link_token_hash": string | null,"number": string | null,"opportunity_id": number | null,"paid_at": string | null,"parent_invoice_id": number | null,"processing_fee_cents": number,"provider": string,"provider_invoice_id": string | null,"provider_number": string | null,"provider_tried_at": string | null,"recurring_invoice_id": number | null,"recurring_seq": number | null,"repeat_plan": Json | null,"sent_at": string | null,"split_plan": Json | null,"status": string,"status_changed_at": string,"subscription_id": number | null,"subtotal_cents": number,"tax_cents": number,"tax_inclusive": boolean,"taxes": NonNullable<Json>,"terms": string | null,"tip_cents": number,"title": string | null,"total_cents": number,"updated_at": string,"viewed_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_paid_cents"?: number,"booking_appointment_id"?: number | null,"card_unusable_at"?: string | null,"claim_request_id"?: string | null,"claim_until"?: string | null,"client_id": number,"contact_id"?: number | null,"coupon_cents"?: number,"coupon_code"?: string | null,"coupon_id"?: number | null,"created_at"?: string,"created_by"?: string | null,"currency"?: string,"deal_fee_id"?: number | null,"decided_at"?: string | null,"decline_reason"?: string | null,"deposit"?: boolean,"description"?: string | null,"discount"?: Json | null,"discount_cents"?: number,"due_on"?: string | null,"estimate_id"?: number | null,"expires_on"?: string | null,"hosted_url"?: string | null,"id"?: never,"installment_of"?: number | null,"installment_seq"?: number | null,"kind"?: string,"last_viewed_at"?: string | null,"late_fee_seq"?: number | null,"lines"?: NonNullable<Json>,"link_issued_at"?: string | null,"link_token_hash"?: string | null,"number"?: string | null,"opportunity_id"?: number | null,"paid_at"?: string | null,"parent_invoice_id"?: number | null,"processing_fee_cents"?: number,"provider": string,"provider_invoice_id"?: string | null,"provider_number"?: string | null,"provider_tried_at"?: string | null,"recurring_invoice_id"?: number | null,"recurring_seq"?: number | null,"repeat_plan"?: Json | null,"sent_at"?: string | null,"split_plan"?: Json | null,"status": string,"status_changed_at"?: string,"subscription_id"?: number | null,"subtotal_cents"?: number,"tax_cents"?: number,"tax_inclusive"?: boolean,"taxes"?: NonNullable<Json>,"terms"?: string | null,"tip_cents"?: number,"title"?: string | null,"total_cents": number,"updated_at"?: string,"viewed_at"?: string | null
                  }
                  Update: {
                    "amount_paid_cents"?: number,"booking_appointment_id"?: number | null,"card_unusable_at"?: string | null,"claim_request_id"?: string | null,"claim_until"?: string | null,"client_id"?: number,"contact_id"?: number | null,"coupon_cents"?: number,"coupon_code"?: string | null,"coupon_id"?: number | null,"created_at"?: string,"created_by"?: string | null,"currency"?: string,"deal_fee_id"?: number | null,"decided_at"?: string | null,"decline_reason"?: string | null,"deposit"?: boolean,"description"?: string | null,"discount"?: Json | null,"discount_cents"?: number,"due_on"?: string | null,"estimate_id"?: number | null,"expires_on"?: string | null,"hosted_url"?: string | null,"id"?: never,"installment_of"?: number | null,"installment_seq"?: number | null,"kind"?: string,"last_viewed_at"?: string | null,"late_fee_seq"?: number | null,"lines"?: NonNullable<Json>,"link_issued_at"?: string | null,"link_token_hash"?: string | null,"number"?: string | null,"opportunity_id"?: number | null,"paid_at"?: string | null,"parent_invoice_id"?: number | null,"processing_fee_cents"?: number,"provider"?: string,"provider_invoice_id"?: string | null,"provider_number"?: string | null,"provider_tried_at"?: string | null,"recurring_invoice_id"?: number | null,"recurring_seq"?: number | null,"repeat_plan"?: Json | null,"sent_at"?: string | null,"split_plan"?: Json | null,"status"?: string,"status_changed_at"?: string,"subscription_id"?: number | null,"subtotal_cents"?: number,"tax_cents"?: number,"tax_inclusive"?: boolean,"taxes"?: NonNullable<Json>,"terms"?: string | null,"tip_cents"?: number,"title"?: string | null,"total_cents"?: number,"updated_at"?: string,"viewed_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "invoices_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "invoices_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoices_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "invoices_coupon_fkey"
      columns: ["client_id","coupon_id"]
isOneToOne: false
      referencedRelation: "coupons"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "invoices_deal_fee_fkey"
      columns: ["client_id","deal_fee_id"]
isOneToOne: false
      referencedRelation: "deal_fees"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "invoices_estimate_fkey"
      columns: ["client_id","estimate_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "invoices_installment_fkey"
      columns: ["client_id","installment_of"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "invoices_parent_fkey"
      columns: ["client_id","parent_invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "invoices_recurring_fkey"
      columns: ["client_id","recurring_invoice_id"]
isOneToOne: false
      referencedRelation: "recurring_invoices"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "invoices_subscription_fkey"
      columns: ["client_id","subscription_id"]
isOneToOne: false
      referencedRelation: "subscriptions"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"lead_facts": {
                  Row: {
                    "attribution": string | null,"client_id": number,"created_at": string,"expires_at": string | null,"fetched_at": string,"id": number,"kind": string,"lead_id": number,"personal": boolean,"recorded_by": string | null,"source_kind": string,"source_ref": string | null,"updated_at": string,"value": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "attribution"?: string | null,"client_id": number,"created_at"?: string,"expires_at"?: string | null,"fetched_at"?: string,"id"?: never,"kind": string,"lead_id": number,"personal"?: boolean,"recorded_by"?: string | null,"source_kind": string,"source_ref"?: string | null,"updated_at"?: string,"value": NonNullable<Json>
                  }
                  Update: {
                    "attribution"?: string | null,"client_id"?: number,"created_at"?: string,"expires_at"?: string | null,"fetched_at"?: string,"id"?: never,"kind"?: string,"lead_id"?: number,"personal"?: boolean,"recorded_by"?: string | null,"source_kind"?: string,"source_ref"?: string | null,"updated_at"?: string,"value"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "lead_facts_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lead_facts_client_id_lead_id_fkey"
      columns: ["client_id","lead_id"]
isOneToOne: false
      referencedRelation: "outbound_leads"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"lead_signals": {
                  Row: {
                    "call_id": number | null,"client_id": number,"created_at": string,"expires_at": string | null,"finding_id": number | null,"id": number,"kind": string,"lead_id": number,"message_id": number | null,"seen_at": string,"strength": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "call_id"?: number | null,"client_id": number,"created_at"?: string,"expires_at"?: string | null,"finding_id"?: number | null,"id"?: never,"kind": string,"lead_id": number,"message_id"?: number | null,"seen_at"?: string,"strength": number,"updated_at"?: string
                  }
                  Update: {
                    "call_id"?: number | null,"client_id"?: number,"created_at"?: string,"expires_at"?: string | null,"finding_id"?: number | null,"id"?: never,"kind"?: string,"lead_id"?: number,"message_id"?: number | null,"seen_at"?: string,"strength"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lead_signals_client_id_call_id_fkey"
      columns: ["client_id","call_id"]
isOneToOne: false
      referencedRelation: "calls"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "lead_signals_client_id_finding_id_fkey"
      columns: ["client_id","finding_id"]
isOneToOne: false
      referencedRelation: "business_audit_findings"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "lead_signals_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lead_signals_client_id_lead_id_fkey"
      columns: ["client_id","lead_id"]
isOneToOne: false
      referencedRelation: "outbound_leads"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "lead_signals_client_id_message_id_fkey"
      columns: ["client_id","message_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"lender_agreements": {
                  Row: {
                    "auto_renew": boolean | null,"clawback_days": number | null,"clawback_returns_after_repayment": boolean | null,"client_id": number,"counsel_reviewed_on": string | null,"created_at": string,"data_security_duty": string | null,"ends_on": string | null,"exclusivity": string | null,"extra_client_fee_allowed": boolean | null,"id": number,"insurance_duty": string | null,"lender_id": number,"non_circumvention": string | null,"notice_days": number | null,"program_id": number | null,"prospect_protection": string | null,"renewal_check_days": number | null,"section_refs": Json | null,"signed_on": string | null,"status": string,"term_months": number | null,"updated_at": string,"vault_document_id": number | null,"volume_minimum_cents": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "auto_renew"?: boolean | null,"clawback_days"?: number | null,"clawback_returns_after_repayment"?: boolean | null,"client_id": number,"counsel_reviewed_on"?: string | null,"created_at"?: string,"data_security_duty"?: string | null,"ends_on"?: string | null,"exclusivity"?: string | null,"extra_client_fee_allowed"?: boolean | null,"id"?: never,"insurance_duty"?: string | null,"lender_id": number,"non_circumvention"?: string | null,"notice_days"?: number | null,"program_id"?: number | null,"prospect_protection"?: string | null,"renewal_check_days"?: number | null,"section_refs"?: Json | null,"signed_on"?: string | null,"status"?: string,"term_months"?: number | null,"updated_at"?: string,"vault_document_id"?: number | null,"volume_minimum_cents"?: number | null
                  }
                  Update: {
                    "auto_renew"?: boolean | null,"clawback_days"?: number | null,"clawback_returns_after_repayment"?: boolean | null,"client_id"?: number,"counsel_reviewed_on"?: string | null,"created_at"?: string,"data_security_duty"?: string | null,"ends_on"?: string | null,"exclusivity"?: string | null,"extra_client_fee_allowed"?: boolean | null,"id"?: never,"insurance_duty"?: string | null,"lender_id"?: number,"non_circumvention"?: string | null,"notice_days"?: number | null,"program_id"?: number | null,"prospect_protection"?: string | null,"renewal_check_days"?: number | null,"section_refs"?: Json | null,"signed_on"?: string | null,"status"?: string,"term_months"?: number | null,"updated_at"?: string,"vault_document_id"?: number | null,"volume_minimum_cents"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "lender_agreements_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lender_agreements_client_id_lender_id_fkey"
      columns: ["client_id","lender_id"]
isOneToOne: false
      referencedRelation: "lenders"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "lender_agreements_client_id_lender_id_program_id_fkey"
      columns: ["client_id","lender_id","program_id"]
isOneToOne: false
      referencedRelation: "lender_programs"
      referencedColumns: ["client_id","lender_id","id"]
    },{
      foreignKeyName: "lender_agreements_client_id_vault_document_id_fkey"
      columns: ["client_id","vault_document_id"]
isOneToOne: false
      referencedRelation: "vault_documents"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"lender_commission_rules": {
                  Row: {
                    "agreement_id": number,"basis": string | null,"client_id": number,"created_at": string,"id": number,"payout_days": number | null,"payout_timing": string | null,"position": number | null,"product": string | null,"rate_bp": number | null,"renewal_rate_bp": number | null,"section_ref": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agreement_id": number,"basis"?: string | null,"client_id": number,"created_at"?: string,"id"?: never,"payout_days"?: number | null,"payout_timing"?: string | null,"position"?: number | null,"product"?: string | null,"rate_bp"?: number | null,"renewal_rate_bp"?: number | null,"section_ref"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "agreement_id"?: number,"basis"?: string | null,"client_id"?: number,"created_at"?: string,"id"?: never,"payout_days"?: number | null,"payout_timing"?: string | null,"position"?: number | null,"product"?: string | null,"rate_bp"?: number | null,"renewal_rate_bp"?: number | null,"section_ref"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lender_commission_rules_client_id_agreement_id_fkey"
      columns: ["client_id","agreement_id"]
isOneToOne: false
      referencedRelation: "lender_agreements"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "lender_commission_rules_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"lender_criteria": {
                  Row: {
                    "bankruptcy_rule": string | null,"client_id": number,"created_at": string,"entity_types": (string)[] | null,"excluded_industries": (string)[] | null,"excluded_states": (string)[] | null,"hard_pull_when": string | null,"id": number,"lender_id": number,"max_amount_cents": number | null,"max_dti_bp": number | null,"max_negative_days_90d": number | null,"max_nsfs_90d": number | null,"max_positions": number | null,"max_term_months": number | null,"min_amount_cents": number | null,"min_annual_income_cents": number | null,"min_annual_revenue_cents": number | null,"min_avg_daily_balance_cents": number | null,"min_avg_deposits_cents": number | null,"min_monthly_revenue_cents": number | null,"min_months": number | null,"min_score": number | null,"min_term_months": number | null,"product": string,"pull_type": string | null,"required_documents": (string)[] | null,"required_items": (string)[],"score_model": string | null,"sources": NonNullable<Json>,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bankruptcy_rule"?: string | null,"client_id": number,"created_at"?: string,"entity_types"?: (string)[] | null,"excluded_industries"?: (string)[] | null,"excluded_states"?: (string)[] | null,"hard_pull_when"?: string | null,"id"?: never,"lender_id": number,"max_amount_cents"?: number | null,"max_dti_bp"?: number | null,"max_negative_days_90d"?: number | null,"max_nsfs_90d"?: number | null,"max_positions"?: number | null,"max_term_months"?: number | null,"min_amount_cents"?: number | null,"min_annual_income_cents"?: number | null,"min_annual_revenue_cents"?: number | null,"min_avg_daily_balance_cents"?: number | null,"min_avg_deposits_cents"?: number | null,"min_monthly_revenue_cents"?: number | null,"min_months"?: number | null,"min_score"?: number | null,"min_term_months"?: number | null,"product": string,"pull_type"?: string | null,"required_documents"?: (string)[] | null,"required_items"?: (string)[],"score_model"?: string | null,"sources"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Update: {
                    "bankruptcy_rule"?: string | null,"client_id"?: number,"created_at"?: string,"entity_types"?: (string)[] | null,"excluded_industries"?: (string)[] | null,"excluded_states"?: (string)[] | null,"hard_pull_when"?: string | null,"id"?: never,"lender_id"?: number,"max_amount_cents"?: number | null,"max_dti_bp"?: number | null,"max_negative_days_90d"?: number | null,"max_nsfs_90d"?: number | null,"max_positions"?: number | null,"max_term_months"?: number | null,"min_amount_cents"?: number | null,"min_annual_income_cents"?: number | null,"min_annual_revenue_cents"?: number | null,"min_avg_daily_balance_cents"?: number | null,"min_avg_deposits_cents"?: number | null,"min_monthly_revenue_cents"?: number | null,"min_months"?: number | null,"min_score"?: number | null,"min_term_months"?: number | null,"product"?: string,"pull_type"?: string | null,"required_documents"?: (string)[] | null,"required_items"?: (string)[],"score_model"?: string | null,"sources"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lender_criteria_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lender_criteria_client_id_lender_id_fkey"
      columns: ["client_id","lender_id"]
isOneToOne: false
      referencedRelation: "lenders"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"lender_programs": {
                  Row: {
                    "client_id": number,"created_at": string,"gates": NonNullable<Json>,"id": number,"key": string,"lender_id": number,"method": string | null,"name": string,"opportunity_id": number | null,"products": (string)[],"questions": NonNullable<Json>,"reply_hours": number | null,"reply_source": string | null,"reply_text": string | null,"type": string | null,"updated_at": string,"url": string | null,"verified_on": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"gates"?: NonNullable<Json>,"id"?: never,"key": string,"lender_id": number,"method"?: string | null,"name": string,"opportunity_id"?: number | null,"products"?: (string)[],"questions"?: NonNullable<Json>,"reply_hours"?: number | null,"reply_source"?: string | null,"reply_text"?: string | null,"type"?: string | null,"updated_at"?: string,"url"?: string | null,"verified_on"?: string | null
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"gates"?: NonNullable<Json>,"id"?: never,"key"?: string,"lender_id"?: number,"method"?: string | null,"name"?: string,"opportunity_id"?: number | null,"products"?: (string)[],"questions"?: NonNullable<Json>,"reply_hours"?: number | null,"reply_source"?: string | null,"reply_text"?: string | null,"type"?: string | null,"updated_at"?: string,"url"?: string | null,"verified_on"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "lender_programs_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lender_programs_client_id_lender_id_fkey"
      columns: ["client_id","lender_id"]
isOneToOne: false
      referencedRelation: "lenders"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "lender_programs_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"lenders": {
                  Row: {
                    "backup_contact_id": number | null,"bans_double_funding": boolean | null,"channel": string | null,"class": string,"client_id": number,"conduct_notes": string | null,"created_at": string,"credentials_location": string | null,"id": number,"manager_contact_id": number | null,"name": string,"next_review_on": string | null,"portal_url": string | null,"status": string,"support_desk": string | null,"turn_time_hours": number | null,"turn_time_source": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "backup_contact_id"?: number | null,"bans_double_funding"?: boolean | null,"channel"?: string | null,"class": string,"client_id": number,"conduct_notes"?: string | null,"created_at"?: string,"credentials_location"?: string | null,"id"?: never,"manager_contact_id"?: number | null,"name": string,"next_review_on"?: string | null,"portal_url"?: string | null,"status"?: string,"support_desk"?: string | null,"turn_time_hours"?: number | null,"turn_time_source"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "backup_contact_id"?: number | null,"bans_double_funding"?: boolean | null,"channel"?: string | null,"class"?: string,"client_id"?: number,"conduct_notes"?: string | null,"created_at"?: string,"credentials_location"?: string | null,"id"?: never,"manager_contact_id"?: number | null,"name"?: string,"next_review_on"?: string | null,"portal_url"?: string | null,"status"?: string,"support_desk"?: string | null,"turn_time_hours"?: number | null,"turn_time_source"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lenders_client_id_backup_contact_id_fkey"
      columns: ["client_id","backup_contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "lenders_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lenders_client_id_manager_contact_id_fkey"
      columns: ["client_id","manager_contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"linkedin_notes": {
                  Row: {
                    "client_id": number,"created_at": string,"fact_reasons": NonNullable<Json>,"fact_result": string | null,"id": number,"lead_id": number,"note": string,"passed": boolean | null,"profile_url": string,"replied_at": string | null,"reply_by": string | null,"reply_note": string | null,"rules_problems": NonNullable<Json>,"saved_by": string | null,"sent_at": string | null,"sent_by": string | null,"structure": NonNullable<Json>,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"fact_reasons"?: NonNullable<Json>,"fact_result"?: string | null,"id"?: never,"lead_id": number,"note": string,"passed"?: never,"profile_url": string,"replied_at"?: string | null,"reply_by"?: string | null,"reply_note"?: string | null,"rules_problems"?: NonNullable<Json>,"saved_by"?: string | null,"sent_at"?: string | null,"sent_by"?: string | null,"structure": NonNullable<Json>,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"fact_reasons"?: NonNullable<Json>,"fact_result"?: string | null,"id"?: never,"lead_id"?: number,"note"?: string,"passed"?: never,"profile_url"?: string,"replied_at"?: string | null,"reply_by"?: string | null,"reply_note"?: string | null,"rules_problems"?: NonNullable<Json>,"saved_by"?: string | null,"sent_at"?: string | null,"sent_by"?: string | null,"structure"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "linkedin_notes_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "linkedin_notes_client_id_lead_id_fkey"
      columns: ["client_id","lead_id"]
isOneToOne: true
      referencedRelation: "outbound_leads"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"locations": {
                  Row: {
                    "address": string | null,"client_id": number,"created_at": string,"id": number,"name": string,"phone": string | null,"timezone": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: string | null,"client_id": number,"created_at"?: string,"id"?: never,"name": string,"phone"?: string | null,"timezone"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "address"?: string | null,"client_id"?: number,"created_at"?: string,"id"?: never,"name"?: string,"phone"?: string | null,"timezone"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "locations_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"messages": {
                  Row: {
                    "address_source": string | null,"ai_assist": string | null,"ai_nonce": string | null,"ai_sources": Json | null,"amounts_kept": boolean,"answered_id": number | null,"bcc": (string)[] | null,"body": string | null,"bounce_code": string | null,"bounced_at": string | null,"cc": (string)[] | null,"channel": string,"check_id": number | null,"client_id": number,"client_number": string | null,"contact_id": number | null,"content_sha256": string | null,"created_at": string,"direction": string,"enrollment_id": number | null,"error_code": string | null,"id": number,"kind": string | null,"label_by": string | null,"mailbox_id": number | null,"provider": string | null,"provider_id": string | null,"purpose": string | null,"reply_label": string | null,"request_id": string | null,"sent_at": string | null,"sent_by": string | null,"status": string,"step_run_id": number | null,"subject": string | null,"updated_at": string,"waits_until": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "address_source"?: string | null,"ai_assist"?: string | null,"ai_nonce"?: string | null,"ai_sources"?: Json | null,"amounts_kept"?: boolean,"answered_id"?: number | null,"bcc"?: (string)[] | null,"body"?: string | null,"bounce_code"?: string | null,"bounced_at"?: string | null,"cc"?: (string)[] | null,"channel": string,"check_id"?: number | null,"client_id": number,"client_number"?: string | null,"contact_id"?: number | null,"content_sha256"?: string | null,"created_at"?: string,"direction": string,"enrollment_id"?: number | null,"error_code"?: string | null,"id"?: never,"kind"?: string | null,"label_by"?: string | null,"mailbox_id"?: number | null,"provider"?: string | null,"provider_id"?: string | null,"purpose"?: string | null,"reply_label"?: string | null,"request_id"?: string | null,"sent_at"?: string | null,"sent_by"?: string | null,"status": string,"step_run_id"?: number | null,"subject"?: string | null,"updated_at"?: string,"waits_until"?: string | null
                  }
                  Update: {
                    "address_source"?: string | null,"ai_assist"?: string | null,"ai_nonce"?: string | null,"ai_sources"?: Json | null,"amounts_kept"?: boolean,"answered_id"?: number | null,"bcc"?: (string)[] | null,"body"?: string | null,"bounce_code"?: string | null,"bounced_at"?: string | null,"cc"?: (string)[] | null,"channel"?: string,"check_id"?: number | null,"client_id"?: number,"client_number"?: string | null,"contact_id"?: number | null,"content_sha256"?: string | null,"created_at"?: string,"direction"?: string,"enrollment_id"?: number | null,"error_code"?: string | null,"id"?: never,"kind"?: string | null,"label_by"?: string | null,"mailbox_id"?: number | null,"provider"?: string | null,"provider_id"?: string | null,"purpose"?: string | null,"reply_label"?: string | null,"request_id"?: string | null,"sent_at"?: string | null,"sent_by"?: string | null,"status"?: string,"step_run_id"?: number | null,"subject"?: string | null,"updated_at"?: string,"waits_until"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "messages_answered_fkey"
      columns: ["client_id","answered_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "messages_check_id_fkey"
      columns: ["client_id","check_id"]
isOneToOne: false
      referencedRelation: "outreach_checks"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "messages_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "messages_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "messages_mailbox_id_fkey"
      columns: ["client_id","mailbox_id"]
isOneToOne: false
      referencedRelation: "sender_mailboxes"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"messaging_settings": {
                  Row: {
                    "a2p_provider": string | null,"a2p_status": string,"ai_monthly_cap_cents": number,"calls_abroad": boolean,"client_id": number,"cost_domains_cents": number | null,"cost_seats_cents": number | null,"cost_seeds_cents": number | null,"created_at": string,"email_provider": string | null,"google_warning_handled_at": string | null,"holds": NonNullable<Json>,"marketing_sms_per_day": number,"messaging_service_sid": string | null,"outreach_email_mode": string,"outreach_stopped": boolean,"outreach_voice": Json | null,"paused_reason": string | null,"postal_address": string | null,"quiet_end": string,"quiet_start": string,"rate_cents_per_hour": number,"sms_per_day": number,"sms_provider": string,"state_settings": NonNullable<Json>,"stop_confirmation": boolean,"sunday_start": string,"twilio_account_sid": string | null,"twilio_service_shared": boolean,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "a2p_provider"?: string | null,"a2p_status"?: string,"ai_monthly_cap_cents"?: number,"calls_abroad"?: boolean,"client_id": number,"cost_domains_cents"?: number | null,"cost_seats_cents"?: number | null,"cost_seeds_cents"?: number | null,"created_at"?: string,"email_provider"?: string | null,"google_warning_handled_at"?: string | null,"holds"?: NonNullable<Json>,"marketing_sms_per_day"?: number,"messaging_service_sid"?: string | null,"outreach_email_mode"?: string,"outreach_stopped"?: boolean,"outreach_voice"?: Json | null,"paused_reason"?: string | null,"postal_address"?: string | null,"quiet_end"?: string,"quiet_start"?: string,"rate_cents_per_hour"?: number,"sms_per_day"?: number,"sms_provider"?: string,"state_settings"?: NonNullable<Json>,"stop_confirmation"?: boolean,"sunday_start"?: string,"twilio_account_sid"?: string | null,"twilio_service_shared"?: boolean,"updated_at"?: string
                  }
                  Update: {
                    "a2p_provider"?: string | null,"a2p_status"?: string,"ai_monthly_cap_cents"?: number,"calls_abroad"?: boolean,"client_id"?: number,"cost_domains_cents"?: number | null,"cost_seats_cents"?: number | null,"cost_seeds_cents"?: number | null,"created_at"?: string,"email_provider"?: string | null,"google_warning_handled_at"?: string | null,"holds"?: NonNullable<Json>,"marketing_sms_per_day"?: number,"messaging_service_sid"?: string | null,"outreach_email_mode"?: string,"outreach_stopped"?: boolean,"outreach_voice"?: Json | null,"paused_reason"?: string | null,"postal_address"?: string | null,"quiet_end"?: string,"quiet_start"?: string,"rate_cents_per_hour"?: number,"sms_per_day"?: number,"sms_provider"?: string,"state_settings"?: NonNullable<Json>,"stop_confirmation"?: boolean,"sunday_start"?: string,"twilio_account_sid"?: string | null,"twilio_service_shared"?: boolean,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "messaging_settings_client_id_fkey"
      columns: ["client_id"]
isOneToOne: true
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"notifications": {
                  Row: {
                    "client_id": number,"created_at": string,"engine_key": string | null,"id": number,"last_at": string,"link": string | null,"read_at": string | null,"repeats": number,"text": string,"updated_at": string,"user_id": string,"workflow_id": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"engine_key"?: string | null,"id"?: never,"last_at"?: string,"link"?: string | null,"read_at"?: string | null,"repeats"?: number,"text": string,"updated_at"?: string,"user_id": string,"workflow_id"?: number | null
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"engine_key"?: string | null,"id"?: never,"last_at"?: string,"link"?: string | null,"read_at"?: string | null,"repeats"?: number,"text"?: string,"updated_at"?: string,"user_id"?: string,"workflow_id"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"number_port_steps": {
                  Row: {
                    "client_id": number,"created_at": string,"done_at": string | null,"done_by": string | null,"note": string | null,"number": string,"step": string,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"done_at"?: string | null,"done_by"?: string | null,"note"?: string | null,"number": string,"step": string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"done_at"?: string | null,"done_by"?: string | null,"note"?: string | null,"number"?: string,"step"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "number_port_steps_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"offers": {
                  Row: {
                    "amount_cents": number | null,"apr_basis": string | null,"apr_bp": number | null,"basis_amount_cents": number | null,"chosen_at": string | null,"chosen_by": string | null,"chosen_note": string | null,"chosen_user_agent": string | null,"client_choice": string | null,"client_id": number,"collateral_text": string | null,"created_at": string,"disclosure_document_id": number | null,"disclosure_sent_at": string | null,"expires_on": string | null,"factor_rate": number | null,"fees_text": string | null,"holdback_bp": number | null,"holdback_text": string | null,"id": number,"lender_fees_cents": number | null,"net_disbursed_cents": number | null,"no_disclosure_reason": string | null,"opportunity_id": number,"payment_cents": number | null,"payment_every": string | null,"payment_frequency": string | null,"payoff_advance_id": number | null,"payoff_cents": number | null,"personal_guarantee": boolean | null,"prepayment_text": string | null,"published_at": string | null,"rate_text": string | null,"submission_id": number,"term_months": number | null,"term_text": string | null,"total_repayment_cents": number | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_cents"?: number | null,"apr_basis"?: string | null,"apr_bp"?: number | null,"basis_amount_cents"?: number | null,"chosen_at"?: string | null,"chosen_by"?: string | null,"chosen_note"?: string | null,"chosen_user_agent"?: string | null,"client_choice"?: string | null,"client_id": number,"collateral_text"?: string | null,"created_at"?: string,"disclosure_document_id"?: number | null,"disclosure_sent_at"?: string | null,"expires_on"?: string | null,"factor_rate"?: number | null,"fees_text"?: string | null,"holdback_bp"?: number | null,"holdback_text"?: string | null,"id"?: never,"lender_fees_cents"?: number | null,"net_disbursed_cents"?: number | null,"no_disclosure_reason"?: string | null,"opportunity_id": number,"payment_cents"?: number | null,"payment_every"?: string | null,"payment_frequency"?: string | null,"payoff_advance_id"?: number | null,"payoff_cents"?: number | null,"personal_guarantee"?: boolean | null,"prepayment_text"?: string | null,"published_at"?: string | null,"rate_text"?: string | null,"submission_id": number,"term_months"?: number | null,"term_text"?: string | null,"total_repayment_cents"?: number | null,"updated_at"?: string
                  }
                  Update: {
                    "amount_cents"?: number | null,"apr_basis"?: string | null,"apr_bp"?: number | null,"basis_amount_cents"?: number | null,"chosen_at"?: string | null,"chosen_by"?: string | null,"chosen_note"?: string | null,"chosen_user_agent"?: string | null,"client_choice"?: string | null,"client_id"?: number,"collateral_text"?: string | null,"created_at"?: string,"disclosure_document_id"?: number | null,"disclosure_sent_at"?: string | null,"expires_on"?: string | null,"factor_rate"?: number | null,"fees_text"?: string | null,"holdback_bp"?: number | null,"holdback_text"?: string | null,"id"?: never,"lender_fees_cents"?: number | null,"net_disbursed_cents"?: number | null,"no_disclosure_reason"?: string | null,"opportunity_id"?: number,"payment_cents"?: number | null,"payment_every"?: string | null,"payment_frequency"?: string | null,"payoff_advance_id"?: number | null,"payoff_cents"?: number | null,"personal_guarantee"?: boolean | null,"prepayment_text"?: string | null,"published_at"?: string | null,"rate_text"?: string | null,"submission_id"?: number,"term_months"?: number | null,"term_text"?: string | null,"total_repayment_cents"?: number | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "offers_client_id_disclosure_document_id_fkey"
      columns: ["client_id","disclosure_document_id"]
isOneToOne: false
      referencedRelation: "vault_documents"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "offers_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "offers_client_id_opportunity_id_submission_id_fkey"
      columns: ["client_id","opportunity_id","submission_id"]
isOneToOne: false
      referencedRelation: "submissions"
      referencedColumns: ["client_id","opportunity_id","id"]
    },{
      foreignKeyName: "offers_payoff_advance_fkey"
      columns: ["client_id","opportunity_id","payoff_advance_id"]
isOneToOne: false
      referencedRelation: "funding_advances"
      referencedColumns: ["client_id","opportunity_id","id"]
    }
                  ]
                },"opportunities": {
                  Row: {
                    "client_id": number,"closed_at": string | null,"company_id": number | null,"contact_id": number | null,"created_at": string,"custom": NonNullable<Json>,"id": number,"location_id": number | null,"name": string,"owner_user_id": string | null,"pipeline_id": number,"stage_entered_at": string,"stage_id": number,"status": string,"updated_at": string,"value_cents": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"closed_at"?: string | null,"company_id"?: number | null,"contact_id"?: number | null,"created_at"?: string,"custom"?: NonNullable<Json>,"id"?: never,"location_id"?: number | null,"name": string,"owner_user_id"?: string | null,"pipeline_id": number,"stage_entered_at"?: string,"stage_id": number,"status"?: string,"updated_at"?: string,"value_cents"?: number
                  }
                  Update: {
                    "client_id"?: number,"closed_at"?: string | null,"company_id"?: number | null,"contact_id"?: number | null,"created_at"?: string,"custom"?: NonNullable<Json>,"id"?: never,"location_id"?: number | null,"name"?: string,"owner_user_id"?: string | null,"pipeline_id"?: number,"stage_entered_at"?: string,"stage_id"?: number,"status"?: string,"updated_at"?: string,"value_cents"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "opportunities_client_id_company_id_fkey"
      columns: ["client_id","company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "opportunities_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "opportunities_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "opportunities_client_id_location_id_fkey"
      columns: ["client_id","location_id"]
isOneToOne: false
      referencedRelation: "locations"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "opportunities_client_id_pipeline_id_fkey"
      columns: ["client_id","pipeline_id"]
isOneToOne: false
      referencedRelation: "pipelines"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "opportunities_pipeline_id_stage_id_fkey"
      columns: ["pipeline_id","stage_id"]
isOneToOne: false
      referencedRelation: "pipeline_stages"
      referencedColumns: ["pipeline_id","id"]
    }
                  ]
                },"outbound_leads": {
                  Row: {
                    "address_source": string | null,"audit_id": number | null,"client_id": number,"company_created_by_finder": boolean,"company_id": number | null,"contact_created_by_finder": boolean,"contact_id": number | null,"created_at": string,"decided_at": string | null,"decided_by": string | null,"email": string | null,"email_personal": boolean,"email_status": string,"expires_at": string | null,"id": number,"mailbox_id": number | null,"opportunity_id": number | null,"place_id": string | null,"place_record_ids": (number)[],"reason": string | null,"released_at": string | null,"run_id": number,"source_refs": NonNullable<Json>,"state": string,"strength": number | null,"tier": string | null,"updated_at": string,"verdict": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "address_source"?: string | null,"audit_id"?: number | null,"client_id": number,"company_created_by_finder"?: boolean,"company_id"?: number | null,"contact_created_by_finder"?: boolean,"contact_id"?: number | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"email"?: string | null,"email_personal"?: boolean,"email_status"?: string,"expires_at"?: string | null,"id"?: never,"mailbox_id"?: number | null,"opportunity_id"?: number | null,"place_id"?: string | null,"place_record_ids"?: (number)[],"reason"?: string | null,"released_at"?: string | null,"run_id": number,"source_refs"?: NonNullable<Json>,"state": string,"strength"?: number | null,"tier"?: string | null,"updated_at"?: string,"verdict"?: string | null
                  }
                  Update: {
                    "address_source"?: string | null,"audit_id"?: number | null,"client_id"?: number,"company_created_by_finder"?: boolean,"company_id"?: number | null,"contact_created_by_finder"?: boolean,"contact_id"?: number | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"email"?: string | null,"email_personal"?: boolean,"email_status"?: string,"expires_at"?: string | null,"id"?: never,"mailbox_id"?: number | null,"opportunity_id"?: number | null,"place_id"?: string | null,"place_record_ids"?: (number)[],"reason"?: string | null,"released_at"?: string | null,"run_id"?: number,"source_refs"?: NonNullable<Json>,"state"?: string,"strength"?: number | null,"tier"?: string | null,"updated_at"?: string,"verdict"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "outbound_leads_client_id_audit_id_fkey"
      columns: ["client_id","audit_id"]
isOneToOne: false
      referencedRelation: "business_audits"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "outbound_leads_client_id_company_id_fkey"
      columns: ["client_id","company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "outbound_leads_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "outbound_leads_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "outbound_leads_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "outbound_leads_client_id_run_id_fkey"
      columns: ["client_id","run_id"]
isOneToOne: false
      referencedRelation: "outbound_runs"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "outbound_leads_mailbox_id_fkey"
      columns: ["client_id","mailbox_id"]
isOneToOne: false
      referencedRelation: "sender_mailboxes"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"outbound_runs": {
                  Row: {
                    "avoid_phrases": NonNullable<Json>,"calendar_id": number | null,"client_id": number,"coverage_plan": NonNullable<Json>,"created_at": string,"created_by": string | null,"daily_cap": number | null,"email_mode": string,"ends_on": string | null,"find_counts": NonNullable<Json>,"find_day": string | null,"find_lease": string | null,"find_lease_until": string | null,"find_left": number,"id": number,"kind": string,"min_strength": number,"name": string,"paused_reason": string | null,"reviewers": (string)[],"sources": (string)[],"status": string,"trades": (string)[],"updated_at": string,"weekly_target": number | null,"workflow_id": number | null,"yield_gate": string
                  }
                  ComputedFields: never
                  Insert: {
                    "avoid_phrases"?: NonNullable<Json>,"calendar_id"?: number | null,"client_id": number,"coverage_plan"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"daily_cap"?: number | null,"email_mode"?: string,"ends_on"?: string | null,"find_counts"?: NonNullable<Json>,"find_day"?: string | null,"find_lease"?: string | null,"find_lease_until"?: string | null,"find_left"?: number,"id"?: never,"kind": string,"min_strength"?: number,"name": string,"paused_reason"?: string | null,"reviewers"?: (string)[],"sources"?: (string)[],"status"?: string,"trades"?: (string)[],"updated_at"?: string,"weekly_target"?: number | null,"workflow_id"?: number | null,"yield_gate"?: string
                  }
                  Update: {
                    "avoid_phrases"?: NonNullable<Json>,"calendar_id"?: number | null,"client_id"?: number,"coverage_plan"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"daily_cap"?: number | null,"email_mode"?: string,"ends_on"?: string | null,"find_counts"?: NonNullable<Json>,"find_day"?: string | null,"find_lease"?: string | null,"find_lease_until"?: string | null,"find_left"?: number,"id"?: never,"kind"?: string,"min_strength"?: number,"name"?: string,"paused_reason"?: string | null,"reviewers"?: (string)[],"sources"?: (string)[],"status"?: string,"trades"?: (string)[],"updated_at"?: string,"weekly_target"?: number | null,"workflow_id"?: number | null,"yield_gate"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "outbound_runs_client_id_calendar_id_fkey"
      columns: ["client_id","calendar_id"]
isOneToOne: false
      referencedRelation: "calendars"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "outbound_runs_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "outbound_runs_client_id_workflow_id_fkey"
      columns: ["client_id","workflow_id"]
isOneToOne: false
      referencedRelation: "workflows"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"outbound_seen": {
                  Row: {
                    "client_id": number,"created_at": string,"first_seen": string,"id": number,"key_hash": string,"key_kind": string,"lead_id": number | null,"note": string | null,"reason": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"first_seen"?: string,"id"?: never,"key_hash": string,"key_kind": string,"lead_id"?: number | null,"note"?: string | null,"reason": string,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"first_seen"?: string,"id"?: never,"key_hash"?: string,"key_kind"?: string,"lead_id"?: number | null,"note"?: string | null,"reason"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "outbound_seen_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "outbound_seen_client_id_lead_id_fkey"
      columns: ["client_id","lead_id"]
isOneToOne: false
      referencedRelation: "outbound_leads"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"outreach_checks": {
                  Row: {
                    "approved_at": string | null,"approved_by": string | null,"body": string | null,"client_id": number,"company_name": string,"content_sha256": string,"created_at": string,"edited_by": string | null,"enrollment_id": number | null,"fact_input_sha256": string | null,"fact_reasons": NonNullable<Json>,"fact_result": string | null,"id": number,"kind": string,"lead_id": number,"node_id": string | null,"passed": boolean | null,"previous_message_id": number | null,"reply_message_id": number | null,"revision": number,"rules_problems": NonNullable<Json>,"rules_result": string,"send_at": string | null,"send_code": string | null,"send_until": string | null,"sender_id": string | null,"sent_by": string | null,"step": number | null,"structure": NonNullable<Json>,"subject": string | null,"superseded_by": number | null,"updated_at": string,"visit_no": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"body"?: string | null,"client_id": number,"company_name": string,"content_sha256": string,"created_at"?: string,"edited_by"?: string | null,"enrollment_id"?: number | null,"fact_input_sha256"?: string | null,"fact_reasons"?: NonNullable<Json>,"fact_result"?: string | null,"id"?: never,"kind": string,"lead_id": number,"node_id"?: string | null,"passed"?: never,"previous_message_id"?: number | null,"reply_message_id"?: number | null,"revision": number,"rules_problems"?: NonNullable<Json>,"rules_result": string,"send_at"?: string | null,"send_code"?: string | null,"send_until"?: string | null,"sender_id"?: string | null,"sent_by"?: string | null,"step"?: number | null,"structure": NonNullable<Json>,"subject"?: string | null,"superseded_by"?: number | null,"updated_at"?: string,"visit_no"?: number | null
                  }
                  Update: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"body"?: string | null,"client_id"?: number,"company_name"?: string,"content_sha256"?: string,"created_at"?: string,"edited_by"?: string | null,"enrollment_id"?: number | null,"fact_input_sha256"?: string | null,"fact_reasons"?: NonNullable<Json>,"fact_result"?: string | null,"id"?: never,"kind"?: string,"lead_id"?: number,"node_id"?: string | null,"passed"?: never,"previous_message_id"?: number | null,"reply_message_id"?: number | null,"revision"?: number,"rules_problems"?: NonNullable<Json>,"rules_result"?: string,"send_at"?: string | null,"send_code"?: string | null,"send_until"?: string | null,"sender_id"?: string | null,"sent_by"?: string | null,"step"?: number | null,"structure"?: NonNullable<Json>,"subject"?: string | null,"superseded_by"?: number | null,"updated_at"?: string,"visit_no"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "outreach_checks_client_id_enrollment_id_fkey"
      columns: ["client_id","enrollment_id"]
isOneToOne: false
      referencedRelation: "enrollments"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "outreach_checks_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "outreach_checks_client_id_lead_id_fkey"
      columns: ["client_id","lead_id"]
isOneToOne: false
      referencedRelation: "outbound_leads"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "outreach_checks_client_id_previous_message_id_fkey"
      columns: ["client_id","previous_message_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "outreach_checks_client_id_reply_message_id_fkey"
      columns: ["client_id","reply_message_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "outreach_checks_client_id_superseded_by_fkey"
      columns: ["client_id","superseded_by"]
isOneToOne: false
      referencedRelation: "outreach_checks"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"outreach_gates": {
                  Row: {
                    "checked_at": string,"choice": string | null,"choice_phrase": string | null,"chosen_at": string | null,"chosen_by": string | null,"client_id": number,"counts": NonNullable<Json>,"created_at": string,"decided_at": string | null,"domain_id": number,"gate": number,"id": number,"result": string,"round": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "checked_at"?: string,"choice"?: string | null,"choice_phrase"?: string | null,"chosen_at"?: string | null,"chosen_by"?: string | null,"client_id": number,"counts"?: NonNullable<Json>,"created_at"?: string,"decided_at"?: string | null,"domain_id": number,"gate": number,"id"?: never,"result": string,"round"?: number,"updated_at"?: string
                  }
                  Update: {
                    "checked_at"?: string,"choice"?: string | null,"choice_phrase"?: string | null,"chosen_at"?: string | null,"chosen_by"?: string | null,"client_id"?: number,"counts"?: NonNullable<Json>,"created_at"?: string,"decided_at"?: string | null,"domain_id"?: number,"gate"?: number,"id"?: never,"result"?: string,"round"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "outreach_gates_client_id_domain_id_fkey"
      columns: ["client_id","domain_id"]
isOneToOne: false
      referencedRelation: "sender_domains"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "outreach_gates_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"outreach_source_stops": {
                  Row: {
                    "address_source": string,"client_id": number,"counts": NonNullable<Json>,"created_at": string,"domain_id": number | null,"id": number,"lifted_at": string | null,"lifted_by": string | null,"reason": string,"stopped_at": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address_source": string,"client_id": number,"counts"?: NonNullable<Json>,"created_at"?: string,"domain_id"?: number | null,"id"?: never,"lifted_at"?: string | null,"lifted_by"?: string | null,"reason": string,"stopped_at"?: string,"updated_at"?: string
                  }
                  Update: {
                    "address_source"?: string,"client_id"?: number,"counts"?: NonNullable<Json>,"created_at"?: string,"domain_id"?: number | null,"id"?: never,"lifted_at"?: string | null,"lifted_by"?: string | null,"reason"?: string,"stopped_at"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "outreach_source_stops_client_id_domain_id_fkey"
      columns: ["client_id","domain_id"]
isOneToOne: false
      referencedRelation: "sender_domains"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "outreach_source_stops_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"outreach_suggestions": {
                  Row: {
                    "client_id": number,"counts": NonNullable<Json>,"created_at": string,"decided_at": string | null,"decided_by": string | null,"id": number,"phrase": string,"run_id": number,"sample_now": string,"sample_suggested": string,"status": string,"step": number,"updated_at": string,"week": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"counts": NonNullable<Json>,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"id"?: never,"phrase": string,"run_id": number,"sample_now": string,"sample_suggested": string,"status"?: string,"step": number,"updated_at"?: string,"week": string
                  }
                  Update: {
                    "client_id"?: number,"counts"?: NonNullable<Json>,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"id"?: never,"phrase"?: string,"run_id"?: number,"sample_now"?: string,"sample_suggested"?: string,"status"?: string,"step"?: number,"updated_at"?: string,"week"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "outreach_suggestions_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "outreach_suggestions_client_id_run_id_fkey"
      columns: ["client_id","run_id"]
isOneToOne: false
      referencedRelation: "outbound_runs"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"packs": {
                  Row: {
                    "archetype": string,"created_at": string,"definition": NonNullable<Json>,"id": number,"key": string,"name": string,"published_at": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "archetype": string,"created_at"?: string,"definition": NonNullable<Json>,"id"?: never,"key": string,"name": string,"published_at"?: string,"updated_at"?: string,"version": number
                  }
                  Update: {
                    "archetype"?: string,"created_at"?: string,"definition"?: NonNullable<Json>,"id"?: never,"key"?: string,"name"?: string,"published_at"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    
                  ]
                },"partner_applications": {
                  Row: {
                    "client_id": number,"company": string,"confirmed_at": string | null,"created_at": string,"decided_at": string | null,"decided_by": string | null,"email": string,"id": number,"ip_hash": string,"name": string,"partner_id": number | null,"phone": string,"status": string,"token_expires_at": string | null,"token_hash": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"company": string,"confirmed_at"?: string | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"email": string,"id"?: never,"ip_hash": string,"name": string,"partner_id"?: number | null,"phone": string,"status"?: string,"token_expires_at"?: string | null,"token_hash"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"company"?: string,"confirmed_at"?: string | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"email"?: string,"id"?: never,"ip_hash"?: string,"name"?: string,"partner_id"?: number | null,"phone"?: string,"status"?: string,"token_expires_at"?: string | null,"token_hash"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "partner_applications_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "partner_applications_client_id_partner_id_fkey"
      columns: ["client_id","partner_id"]
isOneToOne: false
      referencedRelation: "partners"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"partner_login_links": {
                  Row: {
                    "client_id": number,"created_at": string,"expires_at": string,"id": number,"partner_user_id": number,"token_hash": string,"updated_at": string,"used_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"expires_at": string,"id"?: never,"partner_user_id": number,"token_hash": string,"updated_at"?: string,"used_at"?: string | null
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"expires_at"?: string,"id"?: never,"partner_user_id"?: number,"token_hash"?: string,"updated_at"?: string,"used_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "partner_login_links_client_id_partner_user_id_fkey"
      columns: ["client_id","partner_user_id"]
isOneToOne: false
      referencedRelation: "partner_users"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"partner_notices": {
                  Row: {
                    "client_id": number,"created_at": string,"detail": NonNullable<Json>,"id": number,"key": string,"kind": string,"last_error": string | null,"locked_until": string | null,"referral_id": number,"sent_at": string | null,"tries": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"detail"?: NonNullable<Json>,"id"?: never,"key": string,"kind": string,"last_error"?: string | null,"locked_until"?: string | null,"referral_id": number,"sent_at"?: string | null,"tries"?: number,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"detail"?: NonNullable<Json>,"id"?: never,"key"?: string,"kind"?: string,"last_error"?: string | null,"locked_until"?: string | null,"referral_id"?: number,"sent_at"?: string | null,"tries"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "partner_notices_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "partner_notices_client_id_referral_id_fkey"
      columns: ["client_id","referral_id"]
isOneToOne: false
      referencedRelation: "referrals"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"partner_programs": {
                  Row: {
                    "agreement_template_id": number | null,"client_id": number,"code": string,"created_at": string,"id": number,"kind": string,"name": string,"pipeline_keys": (string)[],"self_signup": boolean,"unpaid_agreement_template_id": number | null,"updated_at": string,"w9_template_id": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "agreement_template_id"?: number | null,"client_id": number,"code"?: string,"created_at"?: string,"id"?: never,"kind"?: string,"name": string,"pipeline_keys"?: (string)[],"self_signup"?: boolean,"unpaid_agreement_template_id"?: number | null,"updated_at"?: string,"w9_template_id"?: number | null
                  }
                  Update: {
                    "agreement_template_id"?: number | null,"client_id"?: number,"code"?: string,"created_at"?: string,"id"?: never,"kind"?: string,"name"?: string,"pipeline_keys"?: (string)[],"self_signup"?: boolean,"unpaid_agreement_template_id"?: number | null,"updated_at"?: string,"w9_template_id"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "partner_programs_agreement_template_fkey"
      columns: ["client_id","agreement_template_id"]
isOneToOne: false
      referencedRelation: "signing_templates"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "partner_programs_client_id_fkey"
      columns: ["client_id"]
isOneToOne: true
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "partner_programs_unpaid_agreement_template_fkey"
      columns: ["client_id","unpaid_agreement_template_id"]
isOneToOne: false
      referencedRelation: "signing_templates"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "partner_programs_w9_template_fkey"
      columns: ["client_id","w9_template_id"]
isOneToOne: false
      referencedRelation: "signing_templates"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"partner_sessions": {
                  Row: {
                    "client_id": number,"created_at": string,"expires_at": string,"id_hash": string,"partner_user_id": number,"tries": number,"tries_from": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"expires_at": string,"id_hash": string,"partner_user_id": number,"tries"?: number,"tries_from"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"expires_at"?: string,"id_hash"?: string,"partner_user_id"?: number,"tries"?: number,"tries_from"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "partner_sessions_client_id_partner_user_id_fkey"
      columns: ["client_id","partner_user_id"]
isOneToOne: false
      referencedRelation: "partner_users"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"partner_sign_in_tries": {
                  Row: {
                    "at": string,"created_at": string,"id": number,"ip_hash": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "at"?: string,"created_at"?: string,"id"?: never,"ip_hash": string,"updated_at"?: string
                  }
                  Update: {
                    "at"?: string,"created_at"?: string,"id"?: never,"ip_hash"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"partner_uploads": {
                  Row: {
                    "client_id": number,"created_at": string,"id": number,"partner_user_id": number | null,"referral_id": number,"updated_at": string,"vault_document_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"id"?: never,"partner_user_id"?: number | null,"referral_id": number,"updated_at"?: string,"vault_document_id": number
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"id"?: never,"partner_user_id"?: number | null,"referral_id"?: number,"updated_at"?: string,"vault_document_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "partner_uploads_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "partner_uploads_client_id_partner_user_id_fkey"
      columns: ["client_id","partner_user_id"]
isOneToOne: false
      referencedRelation: "partner_users"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "partner_uploads_client_id_referral_id_fkey"
      columns: ["client_id","referral_id"]
isOneToOne: false
      referencedRelation: "referrals"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "partner_uploads_client_id_vault_document_id_fkey"
      columns: ["client_id","vault_document_id"]
isOneToOne: false
      referencedRelation: "vault_documents"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"partner_users": {
                  Row: {
                    "client_id": number,"created_at": string,"email": string,"id": number,"last_sign_in_at": string | null,"name": string,"partner_id": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"email": string,"id"?: never,"last_sign_in_at"?: string | null,"name": string,"partner_id": number,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"email"?: string,"id"?: never,"last_sign_in_at"?: string | null,"name"?: string,"partner_id"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "partner_users_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "partner_users_client_id_partner_id_fkey"
      columns: ["client_id","partner_id"]
isOneToOne: false
      referencedRelation: "partners"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"partners": {
                  Row: {
                    "agreement_request_id": number | null,"client_id": number,"code": string,"contact_id": number | null,"created_at": string,"earns_commission": boolean,"id": number,"kind": string,"name": string,"ref_code": string,"status": string,"tin_value_id": number | null,"updated_at": string,"w9_request_id": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "agreement_request_id"?: number | null,"client_id": number,"code": string,"contact_id"?: number | null,"created_at"?: string,"earns_commission"?: boolean,"id"?: never,"kind": string,"name": string,"ref_code"?: string,"status"?: string,"tin_value_id"?: number | null,"updated_at"?: string,"w9_request_id"?: number | null
                  }
                  Update: {
                    "agreement_request_id"?: number | null,"client_id"?: number,"code"?: string,"contact_id"?: number | null,"created_at"?: string,"earns_commission"?: boolean,"id"?: never,"kind"?: string,"name"?: string,"ref_code"?: string,"status"?: string,"tin_value_id"?: number | null,"updated_at"?: string,"w9_request_id"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "partners_agreement_request_fkey"
      columns: ["client_id","agreement_request_id"]
isOneToOne: false
      referencedRelation: "signing_requests"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "partners_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "partners_contact_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "partners_tin_value_fkey"
      columns: ["client_id","tin_value_id"]
isOneToOne: false
      referencedRelation: "vault_values"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "partners_w9_request_fkey"
      columns: ["client_id","w9_request_id"]
isOneToOne: false
      referencedRelation: "signing_requests"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"payment_settings": {
                  Row: {
                    "business_address": string | null,"business_name": string | null,"business_phone": string | null,"client_id": number,"created_at": string,"default_provider": string,"deposit_percent_bp": number,"deposit_state": string | null,"estimate_expiry_days": number,"estimate_prefix": string,"invoice_due_days": number,"invoice_prefix": string,"invoice_terms": string | null,"invoice_title": string,"late_fee": Json | null,"logo_url": string | null,"tax_rates": NonNullable<Json>,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_address"?: string | null,"business_name"?: string | null,"business_phone"?: string | null,"client_id": number,"created_at"?: string,"default_provider"?: string,"deposit_percent_bp"?: number,"deposit_state"?: string | null,"estimate_expiry_days"?: number,"estimate_prefix"?: string,"invoice_due_days"?: number,"invoice_prefix"?: string,"invoice_terms"?: string | null,"invoice_title"?: string,"late_fee"?: Json | null,"logo_url"?: string | null,"tax_rates"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Update: {
                    "business_address"?: string | null,"business_name"?: string | null,"business_phone"?: string | null,"client_id"?: number,"created_at"?: string,"default_provider"?: string,"deposit_percent_bp"?: number,"deposit_state"?: string | null,"estimate_expiry_days"?: number,"estimate_prefix"?: string,"invoice_due_days"?: number,"invoice_prefix"?: string,"invoice_terms"?: string | null,"invoice_title"?: string,"late_fee"?: Json | null,"logo_url"?: string | null,"tax_rates"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "payment_settings_client_id_fkey"
      columns: ["client_id"]
isOneToOne: true
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"payments": {
                  Row: {
                    "amount_cents": number,"client_id": number,"contact_id": number | null,"created_at": string,"failure_code": string | null,"id": number,"invoice_id": number | null,"method": string | null,"note": string | null,"opportunity_id": number | null,"paid_at": string | null,"provider": string,"provider_payment_id": string,"recorded_by": string | null,"recovered_by_enrollment_id": number | null,"refunded_cents": number,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_cents": number,"client_id": number,"contact_id"?: number | null,"created_at"?: string,"failure_code"?: string | null,"id"?: never,"invoice_id"?: number | null,"method"?: string | null,"note"?: string | null,"opportunity_id"?: number | null,"paid_at"?: string | null,"provider": string,"provider_payment_id": string,"recorded_by"?: string | null,"recovered_by_enrollment_id"?: number | null,"refunded_cents"?: number,"status": string,"updated_at"?: string
                  }
                  Update: {
                    "amount_cents"?: number,"client_id"?: number,"contact_id"?: number | null,"created_at"?: string,"failure_code"?: string | null,"id"?: never,"invoice_id"?: number | null,"method"?: string | null,"note"?: string | null,"opportunity_id"?: number | null,"paid_at"?: string | null,"provider"?: string,"provider_payment_id"?: string,"recorded_by"?: string | null,"recovered_by_enrollment_id"?: number | null,"refunded_cents"?: number,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "payments_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "payments_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payments_client_id_invoice_id_fkey"
      columns: ["client_id","invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "payments_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"payouts": {
                  Row: {
                    "client_id": number,"created_at": string,"created_by": string | null,"id": number,"method": string,"paid_on": string,"partner_id": number,"reference": string | null,"total_cents": number,"updated_at": string,"void_reason": string | null,"voided_at": string | null,"voided_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"method": string,"paid_on": string,"partner_id": number,"reference"?: string | null,"total_cents": number,"updated_at"?: string,"void_reason"?: string | null,"voided_at"?: string | null,"voided_by"?: string | null
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"method"?: string,"paid_on"?: string,"partner_id"?: number,"reference"?: string | null,"total_cents"?: number,"updated_at"?: string,"void_reason"?: string | null,"voided_at"?: string | null,"voided_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "payouts_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payouts_client_id_partner_id_fkey"
      columns: ["client_id","partner_id"]
isOneToOne: false
      referencedRelation: "partners"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"person_google": {
                  Row: {
                    "account_ref": string | null,"client_id": number,"connected_at": string,"created_at": string,"last_error_code": string | null,"next_poll_at": string,"poll_locked_until": string | null,"scopes": (string)[],"status": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_ref"?: string | null,"client_id": number,"connected_at"?: string,"created_at"?: string,"last_error_code"?: string | null,"next_poll_at"?: string,"poll_locked_until"?: string | null,"scopes"?: (string)[],"status"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "account_ref"?: string | null,"client_id"?: number,"connected_at"?: string,"created_at"?: string,"last_error_code"?: string | null,"next_poll_at"?: string,"poll_locked_until"?: string | null,"scopes"?: (string)[],"status"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "person_google_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"phone_numbers": {
                  Row: {
                    "bought_in_app": boolean,"client_id": number,"created_at": string,"e164": string,"forward_to": (string)[],"id": number,"is_default": boolean,"label": string | null,"member_user_id": string | null,"number_type": string | null,"provider": string,"provider_ref": string,"receptionist_mode": string,"record_calls": boolean,"record_notice": string,"ring_seconds": number,"text_optin_at": string | null,"text_optin_by": string | null,"text_optin_listed": boolean,"transcribe_calls": boolean,"updated_at": string,"voice_on": boolean,"voicemail_greeting": string | null,"ring_to": (string)[] | null
                  }
                  ComputedFields: "ring_to"
                  Insert: {
                    "bought_in_app"?: boolean,"client_id": number,"created_at"?: string,"e164": string,"forward_to"?: (string)[],"id"?: never,"is_default"?: boolean,"label"?: string | null,"member_user_id"?: string | null,"number_type"?: string | null,"provider": string,"provider_ref": string,"receptionist_mode"?: string,"record_calls"?: boolean,"record_notice"?: string,"ring_seconds"?: number,"text_optin_at"?: string | null,"text_optin_by"?: string | null,"text_optin_listed"?: boolean,"transcribe_calls"?: boolean,"updated_at"?: string,"voice_on"?: boolean,"voicemail_greeting"?: string | null
                  }
                  Update: {
                    "bought_in_app"?: boolean,"client_id"?: number,"created_at"?: string,"e164"?: string,"forward_to"?: (string)[],"id"?: never,"is_default"?: boolean,"label"?: string | null,"member_user_id"?: string | null,"number_type"?: string | null,"provider"?: string,"provider_ref"?: string,"receptionist_mode"?: string,"record_calls"?: boolean,"record_notice"?: string,"ring_seconds"?: number,"text_optin_at"?: string | null,"text_optin_by"?: string | null,"text_optin_listed"?: boolean,"transcribe_calls"?: boolean,"updated_at"?: string,"voice_on"?: boolean,"voicemail_greeting"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "phone_numbers_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"pipeline_stages": {
                  Row: {
                    "checklist": Json | null,"client_id": number,"created_at": string,"id": number,"key": string,"kind": string,"name": string,"pipeline_id": number,"position": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "checklist"?: Json | null,"client_id": number,"created_at"?: string,"id"?: never,"key": string,"kind"?: string,"name": string,"pipeline_id": number,"position"?: number,"updated_at"?: string
                  }
                  Update: {
                    "checklist"?: Json | null,"client_id"?: number,"created_at"?: string,"id"?: never,"key"?: string,"kind"?: string,"name"?: string,"pipeline_id"?: number,"position"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pipeline_stages_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pipeline_stages_client_id_pipeline_id_fkey"
      columns: ["client_id","pipeline_id"]
isOneToOne: false
      referencedRelation: "pipelines"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"pipelines": {
                  Row: {
                    "client_id": number,"created_at": string,"id": number,"key": string,"name": string,"position": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"id"?: never,"key": string,"name": string,"position"?: number,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"id"?: never,"key"?: string,"name"?: string,"position"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pipelines_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"postmaster_entries": {
                  Row: {
                    "client_id": number,"created_at": string,"domain_id": number,"id": number,"rate": number | null,"recorded_by": string | null,"updated_at": string,"week_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"domain_id": number,"id"?: never,"rate"?: number | null,"recorded_by"?: string | null,"updated_at"?: string,"week_start": string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"domain_id"?: number,"id"?: never,"rate"?: number | null,"recorded_by"?: string | null,"updated_at"?: string,"week_start"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "postmaster_entries_client_id_domain_id_fkey"
      columns: ["client_id","domain_id"]
isOneToOne: false
      referencedRelation: "sender_domains"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "postmaster_entries_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"proposal_versions": {
                  Row: {
                    "client_id": number,"content": NonNullable<Json>,"created_at": string,"id": number,"proposal_id": number,"sent_at": string,"sent_by": string | null,"updated_at": string,"valid_until": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"content": NonNullable<Json>,"created_at"?: string,"id"?: never,"proposal_id": number,"sent_at"?: string,"sent_by"?: string | null,"updated_at"?: string,"valid_until": string,"version": number
                  }
                  Update: {
                    "client_id"?: number,"content"?: NonNullable<Json>,"created_at"?: string,"id"?: never,"proposal_id"?: number,"sent_at"?: string,"sent_by"?: string | null,"updated_at"?: string,"valid_until"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "proposal_versions_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "proposal_versions_client_id_proposal_id_fkey"
      columns: ["client_id","proposal_id"]
isOneToOne: false
      referencedRelation: "proposals"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"proposals": {
                  Row: {
                    "client_id": number,"created_at": string,"created_by": string | null,"draft": NonNullable<Json>,"first_viewed_at": string | null,"followup_task_id": number | null,"id": number,"last_viewed_at": string | null,"link_expires_at": string | null,"link_revoked_at": string | null,"link_token_hash": string | null,"opportunity_id": number,"updated_at": string,"visit_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"created_by"?: string | null,"draft"?: NonNullable<Json>,"first_viewed_at"?: string | null,"followup_task_id"?: number | null,"id"?: never,"last_viewed_at"?: string | null,"link_expires_at"?: string | null,"link_revoked_at"?: string | null,"link_token_hash"?: string | null,"opportunity_id": number,"updated_at"?: string,"visit_count"?: number
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"created_by"?: string | null,"draft"?: NonNullable<Json>,"first_viewed_at"?: string | null,"followup_task_id"?: number | null,"id"?: never,"last_viewed_at"?: string | null,"link_expires_at"?: string | null,"link_revoked_at"?: string | null,"link_token_hash"?: string | null,"opportunity_id"?: number,"updated_at"?: string,"visit_count"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "proposals_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "proposals_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: true
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"readiness_inputs": {
                  Row: {
                    "client_id": number,"contact_id": number,"created_at": string,"id": number,"inputs": NonNullable<Json>,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"contact_id": number,"created_at"?: string,"id"?: never,"inputs"?: NonNullable<Json>,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "client_id"?: number,"contact_id"?: number,"created_at"?: string,"id"?: never,"inputs"?: NonNullable<Json>,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "readiness_inputs_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: true
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "readiness_inputs_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"receptionist_gaps": {
                  Row: {
                    "client_id": number,"closed_at": string | null,"closed_by": string | null,"created_at": string,"id": number,"key_sha256": string,"knowledge_id": number | null,"last_at": string,"message_id": number | null,"question": string,"session_id": string | null,"source": string,"status": string,"task_id": number | null,"times_asked": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"closed_at"?: string | null,"closed_by"?: string | null,"created_at"?: string,"id"?: never,"key_sha256": string,"knowledge_id"?: number | null,"last_at"?: string,"message_id"?: number | null,"question": string,"session_id"?: string | null,"source": string,"status"?: string,"task_id"?: number | null,"times_asked"?: number,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"closed_at"?: string | null,"closed_by"?: string | null,"created_at"?: string,"id"?: never,"key_sha256"?: string,"knowledge_id"?: number | null,"last_at"?: string,"message_id"?: number | null,"question"?: string,"session_id"?: string | null,"source"?: string,"status"?: string,"task_id"?: number | null,"times_asked"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "receptionist_gaps_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "receptionist_gaps_client_id_knowledge_id_fkey"
      columns: ["client_id","knowledge_id"]
isOneToOne: false
      referencedRelation: "receptionist_knowledge"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "receptionist_gaps_client_id_message_id_fkey"
      columns: ["client_id","message_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "receptionist_gaps_client_id_session_id_fkey"
      columns: ["client_id","session_id"]
isOneToOne: false
      referencedRelation: "receptionist_sessions"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "receptionist_gaps_client_id_task_id_fkey"
      columns: ["client_id","task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"receptionist_knowledge": {
                  Row: {
                    "body": string,"chars": number | null,"checked_at": string | null,"client_id": number,"created_at": string,"created_by": string | null,"failure": string | null,"failures": number,"fetched_at": string | null,"id": number,"kind": string,"locked_until": string | null,"question": string | null,"refresh": string | null,"source_url": string | null,"status": string,"title": string | null,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"chars"?: never,"checked_at"?: string | null,"client_id": number,"created_at"?: string,"created_by"?: string | null,"failure"?: string | null,"failures"?: number,"fetched_at"?: string | null,"id"?: never,"kind": string,"locked_until"?: string | null,"question"?: string | null,"refresh"?: string | null,"source_url"?: string | null,"status"?: string,"title"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "body"?: string,"chars"?: never,"checked_at"?: string | null,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"failure"?: string | null,"failures"?: number,"fetched_at"?: string | null,"id"?: never,"kind"?: string,"locked_until"?: string | null,"question"?: string | null,"refresh"?: string | null,"source_url"?: string | null,"status"?: string,"title"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "receptionist_knowledge_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"receptionist_sessions": {
                  Row: {
                    "actions": NonNullable<Json>,"ai_cost_microcents": number,"appointment_id": number | null,"brain": Json | null,"call_id": number | null,"caller_sha256": string | null,"caller_verified": boolean,"client_id": number,"contact_id": number | null,"created_at": string,"ended_at": string | null,"failure": string | null,"handover_reason": string | null,"id": string,"key_sha256": string | null,"key_used_at": string | null,"kind": string,"latency_p50_ms": number | null,"latency_p95_ms": number | null,"life_safety": boolean,"minutes_taken": number,"next": Json | null,"notice_sent_at": string | null,"outcome": string | null,"reconnects": number,"seconds": number | null,"socket_gen": number,"socket_open_at": string | null,"speech_cost_microcents": number,"started_at": string,"turns": NonNullable<Json>,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actions"?: NonNullable<Json>,"ai_cost_microcents"?: number,"appointment_id"?: number | null,"brain"?: Json | null,"call_id"?: number | null,"caller_sha256"?: string | null,"caller_verified"?: boolean,"client_id": number,"contact_id"?: number | null,"created_at"?: string,"ended_at"?: string | null,"failure"?: string | null,"handover_reason"?: string | null,"id"?: string,"key_sha256"?: string | null,"key_used_at"?: string | null,"kind": string,"latency_p50_ms"?: number | null,"latency_p95_ms"?: number | null,"life_safety"?: boolean,"minutes_taken"?: number,"next"?: Json | null,"notice_sent_at"?: string | null,"outcome"?: string | null,"reconnects"?: number,"seconds"?: number | null,"socket_gen"?: number,"socket_open_at"?: string | null,"speech_cost_microcents"?: number,"started_at"?: string,"turns"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Update: {
                    "actions"?: NonNullable<Json>,"ai_cost_microcents"?: number,"appointment_id"?: number | null,"brain"?: Json | null,"call_id"?: number | null,"caller_sha256"?: string | null,"caller_verified"?: boolean,"client_id"?: number,"contact_id"?: number | null,"created_at"?: string,"ended_at"?: string | null,"failure"?: string | null,"handover_reason"?: string | null,"id"?: string,"key_sha256"?: string | null,"key_used_at"?: string | null,"kind"?: string,"latency_p50_ms"?: number | null,"latency_p95_ms"?: number | null,"life_safety"?: boolean,"minutes_taken"?: number,"next"?: Json | null,"notice_sent_at"?: string | null,"outcome"?: string | null,"reconnects"?: number,"seconds"?: number | null,"socket_gen"?: number,"socket_open_at"?: string | null,"speech_cost_microcents"?: number,"started_at"?: string,"turns"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "receptionist_sessions_appointment_fkey"
      columns: ["client_id","appointment_id"]
isOneToOne: false
      referencedRelation: "appointments"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "receptionist_sessions_client_id_call_id_fkey"
      columns: ["client_id","call_id"]
isOneToOne: false
      referencedRelation: "calls"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "receptionist_sessions_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "receptionist_sessions_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"receptionist_settings": {
                  Row: {
                    "allowed_calendars": (number)[],"allowed_fields": (string)[],"allowed_workflows": (number)[],"client_id": number,"created_at": string,"emergency_approved_at": string | null,"emergency_approved_by": string | null,"key_2": Json | null,"key_3": Json | null,"live_at": string | null,"live_by": string | null,"message_to": string | null,"name_greeting": boolean,"not_health_at": string | null,"not_health_by": string | null,"on_call": (string)[],"paused_reason": string | null,"record": boolean,"retention": string | null,"status": string,"template_key": string | null,"template_version": number | null,"updated_at": string,"voice": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "allowed_calendars"?: (number)[],"allowed_fields"?: (string)[],"allowed_workflows"?: (number)[],"client_id": number,"created_at"?: string,"emergency_approved_at"?: string | null,"emergency_approved_by"?: string | null,"key_2"?: Json | null,"key_3"?: Json | null,"live_at"?: string | null,"live_by"?: string | null,"message_to"?: string | null,"name_greeting"?: boolean,"not_health_at"?: string | null,"not_health_by"?: string | null,"on_call"?: (string)[],"paused_reason"?: string | null,"record"?: boolean,"retention"?: string | null,"status"?: string,"template_key"?: string | null,"template_version"?: number | null,"updated_at"?: string,"voice"?: string | null
                  }
                  Update: {
                    "allowed_calendars"?: (number)[],"allowed_fields"?: (string)[],"allowed_workflows"?: (number)[],"client_id"?: number,"created_at"?: string,"emergency_approved_at"?: string | null,"emergency_approved_by"?: string | null,"key_2"?: Json | null,"key_3"?: Json | null,"live_at"?: string | null,"live_by"?: string | null,"message_to"?: string | null,"name_greeting"?: boolean,"not_health_at"?: string | null,"not_health_by"?: string | null,"on_call"?: (string)[],"paused_reason"?: string | null,"record"?: boolean,"retention"?: string | null,"status"?: string,"template_key"?: string | null,"template_version"?: number | null,"updated_at"?: string,"voice"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "receptionist_settings_client_id_fkey"
      columns: ["client_id"]
isOneToOne: true
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"recurring_invoices": {
                  Row: {
                    "active": boolean,"anchor_on": string,"client_id": number,"contact_id": number,"coupon_code": string | null,"coupon_id": number | null,"coupon_until": string | null,"created_at": string,"created_by": string | null,"description": string,"ends_on": string | null,"frequency": string,"id": number,"interval": number,"issued_count": number,"lines": NonNullable<Json>,"max_count": number | null,"money": NonNullable<Json>,"money_coupon": Json | null,"next_issue_on": string,"send_days_before": number,"source_invoice_id": number | null,"tax_inclusive": boolean,"terms": string | null,"title": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"anchor_on": string,"client_id": number,"contact_id": number,"coupon_code"?: string | null,"coupon_id"?: number | null,"coupon_until"?: string | null,"created_at"?: string,"created_by"?: string | null,"description": string,"ends_on"?: string | null,"frequency": string,"id"?: never,"interval": number,"issued_count"?: number,"lines": NonNullable<Json>,"max_count"?: number | null,"money": NonNullable<Json>,"money_coupon"?: Json | null,"next_issue_on": string,"send_days_before"?: number,"source_invoice_id"?: number | null,"tax_inclusive"?: boolean,"terms"?: string | null,"title"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"anchor_on"?: string,"client_id"?: number,"contact_id"?: number,"coupon_code"?: string | null,"coupon_id"?: number | null,"coupon_until"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string,"ends_on"?: string | null,"frequency"?: string,"id"?: never,"interval"?: number,"issued_count"?: number,"lines"?: NonNullable<Json>,"max_count"?: number | null,"money"?: NonNullable<Json>,"money_coupon"?: Json | null,"next_issue_on"?: string,"send_days_before"?: number,"source_invoice_id"?: number | null,"tax_inclusive"?: boolean,"terms"?: string | null,"title"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "recurring_invoices_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "recurring_invoices_client_id_coupon_id_fkey"
      columns: ["client_id","coupon_id"]
isOneToOne: false
      referencedRelation: "coupons"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "recurring_invoices_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "recurring_invoices_client_id_source_invoice_id_fkey"
      columns: ["client_id","source_invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"referrals": {
                  Row: {
                    "business_name": string,"client_id": number,"confirm_expires_at": string | null,"confirm_hash": string | null,"confirm_sent_at": string | null,"consent_sha256": string,"consent_version": string,"contact_id": number | null,"created_at": string,"decided_at": string | null,"decided_by": string | null,"first_name": string,"funded_at": string | null,"id": number,"last_name": string,"notes": string | null,"opportunity_id": number | null,"outcome": string,"owner_consent_at": string | null,"owner_ip": string | null,"owner_user_agent": string | null,"partner_id": number,"partner_user_id": number | null,"purpose": string,"source": string,"submit_ip": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_name": string,"client_id": number,"confirm_expires_at"?: string | null,"confirm_hash"?: string | null,"confirm_sent_at"?: string | null,"consent_sha256": string,"consent_version": string,"contact_id"?: number | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"first_name": string,"funded_at"?: string | null,"id"?: never,"last_name": string,"notes"?: string | null,"opportunity_id"?: number | null,"outcome": string,"owner_consent_at"?: string | null,"owner_ip"?: string | null,"owner_user_agent"?: string | null,"partner_id": number,"partner_user_id"?: number | null,"purpose": string,"source": string,"submit_ip"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "business_name"?: string,"client_id"?: number,"confirm_expires_at"?: string | null,"confirm_hash"?: string | null,"confirm_sent_at"?: string | null,"consent_sha256"?: string,"consent_version"?: string,"contact_id"?: number | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"first_name"?: string,"funded_at"?: string | null,"id"?: never,"last_name"?: string,"notes"?: string | null,"opportunity_id"?: number | null,"outcome"?: string,"owner_consent_at"?: string | null,"owner_ip"?: string | null,"owner_user_agent"?: string | null,"partner_id"?: number,"partner_user_id"?: number | null,"purpose"?: string,"source"?: string,"submit_ip"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "referrals_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "referrals_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "referrals_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: true
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "referrals_client_id_partner_id_fkey"
      columns: ["client_id","partner_id"]
isOneToOne: false
      referencedRelation: "partners"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "referrals_client_id_partner_user_id_fkey"
      columns: ["client_id","partner_user_id"]
isOneToOne: false
      referencedRelation: "partner_users"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"registrations": {
                  Row: {
                    "bond_cents": number | null,"bond_expires_on": string | null,"client_id": number,"created_at": string,"done_at": string | null,"done_by": string | null,"id": number,"kind": string,"number": string | null,"renews_on": string | null,"state": string,"status": string,"updated_at": string,"updated_by": string | null,"vault_document_id": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "bond_cents"?: number | null,"bond_expires_on"?: string | null,"client_id": number,"created_at"?: string,"done_at"?: string | null,"done_by"?: string | null,"id"?: never,"kind": string,"number"?: string | null,"renews_on"?: string | null,"state": string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"vault_document_id"?: number | null
                  }
                  Update: {
                    "bond_cents"?: number | null,"bond_expires_on"?: string | null,"client_id"?: number,"created_at"?: string,"done_at"?: string | null,"done_by"?: string | null,"id"?: never,"kind"?: string,"number"?: string | null,"renews_on"?: string | null,"state"?: string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"vault_document_id"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "registrations_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registrations_client_id_vault_document_id_fkey"
      columns: ["client_id","vault_document_id"]
isOneToOne: false
      referencedRelation: "vault_documents"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"review_locations": {
                  Row: {
                    "average_rating": number | null,"client_id": number,"created_at": string,"full_read_at": string | null,"id": number,"location_ref": string,"new_review_uri": string | null,"next_poll_at": string,"note_code": string | null,"poll_cursor": string | null,"polled_at": string | null,"title": string,"total_reviews": number | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "average_rating"?: number | null,"client_id": number,"created_at"?: string,"full_read_at"?: string | null,"id"?: never,"location_ref": string,"new_review_uri"?: string | null,"next_poll_at"?: string,"note_code"?: string | null,"poll_cursor"?: string | null,"polled_at"?: string | null,"title": string,"total_reviews"?: number | null,"updated_at"?: string
                  }
                  Update: {
                    "average_rating"?: number | null,"client_id"?: number,"created_at"?: string,"full_read_at"?: string | null,"id"?: never,"location_ref"?: string,"new_review_uri"?: string | null,"next_poll_at"?: string,"note_code"?: string | null,"poll_cursor"?: string | null,"polled_at"?: string | null,"title"?: string,"total_reviews"?: number | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "review_locations_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"review_settings": {
                  Row: {
                    "auto_reply": boolean,"changed_at": string | null,"changed_by": string | null,"client_id": number,"created_at": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auto_reply"?: boolean,"changed_at"?: string | null,"changed_by"?: string | null,"client_id": number,"created_at"?: string,"updated_at"?: string
                  }
                  Update: {
                    "auto_reply"?: boolean,"changed_at"?: string | null,"changed_by"?: string | null,"client_id"?: number,"created_at"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "review_settings_client_id_fkey"
      columns: ["client_id"]
isOneToOne: true
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"reviews": {
                  Row: {
                    "anonymous": boolean,"client_id": number,"comment": string | null,"created_at": string,"fetched_at": string,"id": number,"location_ref": string,"rating": number | null,"replied_at": string | null,"reply_state": string | null,"reply_text": string | null,"review_ref": string,"review_updated_at": string | null,"reviewed_at": string | null,"reviewer_name": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "anonymous"?: boolean,"client_id": number,"comment"?: string | null,"created_at"?: string,"fetched_at"?: string,"id"?: never,"location_ref": string,"rating"?: number | null,"replied_at"?: string | null,"reply_state"?: string | null,"reply_text"?: string | null,"review_ref": string,"review_updated_at"?: string | null,"reviewed_at"?: string | null,"reviewer_name"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "anonymous"?: boolean,"client_id"?: number,"comment"?: string | null,"created_at"?: string,"fetched_at"?: string,"id"?: never,"location_ref"?: string,"rating"?: number | null,"replied_at"?: string | null,"reply_state"?: string | null,"reply_text"?: string | null,"review_ref"?: string,"review_updated_at"?: string | null,"reviewed_at"?: string | null,"reviewer_name"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reviews_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reviews_client_id_location_ref_fkey"
      columns: ["client_id","location_ref"]
isOneToOne: false
      referencedRelation: "review_locations"
      referencedColumns: ["client_id","location_ref"]
    }
                  ]
                },"scheduled_messages": {
                  Row: {
                    "ai_assist": string | null,"ai_nonce": string | null,"amounts_kept": boolean,"attempts": number,"bcc": (string)[],"body": string,"cc": (string)[],"channel": string,"client_id": number,"contact_id": number,"conversation_id": number,"created_at": string,"created_by": string,"error_code": string | null,"from_number": string | null,"id": number,"locked_until": string | null,"recipient": string | null,"request_id": string,"send_at": string,"sent_message_id": number | null,"status": string,"subject": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_assist"?: string | null,"ai_nonce"?: string | null,"amounts_kept"?: boolean,"attempts"?: number,"bcc"?: (string)[],"body": string,"cc"?: (string)[],"channel": string,"client_id": number,"contact_id": number,"conversation_id": number,"created_at"?: string,"created_by": string,"error_code"?: string | null,"from_number"?: string | null,"id"?: never,"locked_until"?: string | null,"recipient"?: string | null,"request_id"?: string,"send_at": string,"sent_message_id"?: number | null,"status"?: string,"subject"?: string,"updated_at"?: string
                  }
                  Update: {
                    "ai_assist"?: string | null,"ai_nonce"?: string | null,"amounts_kept"?: boolean,"attempts"?: number,"bcc"?: (string)[],"body"?: string,"cc"?: (string)[],"channel"?: string,"client_id"?: number,"contact_id"?: number,"conversation_id"?: number,"created_at"?: string,"created_by"?: string,"error_code"?: string | null,"from_number"?: string | null,"id"?: never,"locked_until"?: string | null,"recipient"?: string | null,"request_id"?: string,"send_at"?: string,"sent_message_id"?: number | null,"status"?: string,"subject"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scheduled_messages_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "scheduled_messages_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scheduled_messages_conversation_id_fkey"
      columns: ["conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scheduled_messages_sent_message_id_fkey"
      columns: ["sent_message_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["id"]
    }
                  ]
                },"score_events": {
                  Row: {
                    "automation_event_id": number,"client_id": number,"contact_id": number,"created_at": string,"event_kind": string,"id": number,"points": number,"rule_id": number | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "automation_event_id": number,"client_id": number,"contact_id": number,"created_at"?: string,"event_kind": string,"id"?: never,"points": number,"rule_id"?: number | null,"updated_at"?: string
                  }
                  Update: {
                    "automation_event_id"?: number,"client_id"?: number,"contact_id"?: number,"created_at"?: string,"event_kind"?: string,"id"?: never,"points"?: number,"rule_id"?: number | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "score_events_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "score_events_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "score_events_client_id_rule_id_fkey"
      columns: ["client_id","rule_id"]
isOneToOne: false
      referencedRelation: "scoring_rules"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"scoring_rules": {
                  Row: {
                    "client_id": number,"created_at": string,"enabled": boolean,"event_kind": string,"id": number,"points": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"enabled"?: boolean,"event_kind": string,"id"?: never,"points": number,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"enabled"?: boolean,"event_kind"?: string,"id"?: never,"points"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scoring_rules_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"security_incidents": {
                  Row: {
                    "agency_id": number,"consumers_by_state": NonNullable<Json>,"created_at": string,"discovered_on": string,"id": number,"notices": NonNullable<Json>,"summary": string,"texas_registrant": boolean,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agency_id": number,"consumers_by_state"?: NonNullable<Json>,"created_at"?: string,"discovered_on": string,"id"?: never,"notices"?: NonNullable<Json>,"summary": string,"texas_registrant"?: boolean,"updated_at"?: string
                  }
                  Update: {
                    "agency_id"?: number,"consumers_by_state"?: NonNullable<Json>,"created_at"?: string,"discovered_on"?: string,"id"?: never,"notices"?: NonNullable<Json>,"summary"?: string,"texas_registrant"?: boolean,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "security_incidents_agency_id_fkey"
      columns: ["agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"seed_tests": {
                  Row: {
                    "client_id": number,"created_at": string,"id": number,"mailbox_id": number,"major_spam": number | null,"passed": boolean | null,"recorded_by": string | null,"results": NonNullable<Json>,"sent_at": string,"spam": number | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"id"?: never,"mailbox_id": number,"major_spam"?: never,"passed"?: never,"recorded_by"?: string | null,"results": NonNullable<Json>,"sent_at": string,"spam"?: never,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"id"?: never,"mailbox_id"?: number,"major_spam"?: never,"passed"?: never,"recorded_by"?: string | null,"results"?: NonNullable<Json>,"sent_at"?: string,"spam"?: never,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "seed_tests_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "seed_tests_client_id_mailbox_id_fkey"
      columns: ["client_id","mailbox_id"]
isOneToOne: false
      referencedRelation: "sender_mailboxes"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"segments": {
                  Row: {
                    "client_id": number,"created_at": string,"filter": NonNullable<Json>,"id": number,"key": string | null,"name": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"filter"?: NonNullable<Json>,"id"?: never,"key"?: string | null,"name": string,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"filter"?: NonNullable<Json>,"id"?: never,"key"?: string | null,"name"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "segments_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"sender_domains": {
                  Row: {
                    "added_by": string | null,"checked_at": string | null,"client_id": number,"created_at": string,"domain": string,"gate_stopped_at": string | null,"id": number,"links_aligned_at": string | null,"passed_at": string | null,"records": Json | null,"retired_at": string | null,"status": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_by"?: string | null,"checked_at"?: string | null,"client_id": number,"created_at"?: string,"domain": string,"gate_stopped_at"?: string | null,"id"?: never,"links_aligned_at"?: string | null,"passed_at"?: string | null,"records"?: Json | null,"retired_at"?: string | null,"status"?: never,"updated_at"?: string
                  }
                  Update: {
                    "added_by"?: string | null,"checked_at"?: string | null,"client_id"?: number,"created_at"?: string,"domain"?: string,"gate_stopped_at"?: string | null,"id"?: never,"links_aligned_at"?: string | null,"passed_at"?: string | null,"records"?: Json | null,"retired_at"?: string | null,"status"?: never,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sender_domains_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"sender_mailboxes": {
                  Row: {
                    "address": string | null,"backlog_pending": boolean,"backlog_since": string | null,"cap_today": number,"client_id": number,"connected_at": string | null,"connected_by": string | null,"created_at": string,"domain_id": number,"first_name": string,"google_warning_at": string | null,"health_checked_at": string | null,"history_id": string | null,"id": number,"last_name": string,"last_poll_at": string | null,"last_send_at": string | null,"paused_at": string | null,"paused_kind": string | null,"paused_reason": string | null,"person_id": string | null,"poll_failing_since": string | null,"poll_leased_until": string | null,"ramp_at": string | null,"ramp_cap": number,"ramp_held": string | null,"readable": boolean,"resumed_at": string | null,"resync_after": string | null,"resync_page": string | null,"signals": Json | null,"slowed_reason": string | null,"slowed_until": string | null,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: string | null,"backlog_pending"?: boolean,"backlog_since"?: string | null,"cap_today"?: number,"client_id": number,"connected_at"?: string | null,"connected_by"?: string | null,"created_at"?: string,"domain_id": number,"first_name": string,"google_warning_at"?: string | null,"health_checked_at"?: string | null,"history_id"?: string | null,"id"?: never,"last_name": string,"last_poll_at"?: string | null,"last_send_at"?: string | null,"paused_at"?: string | null,"paused_kind"?: string | null,"paused_reason"?: string | null,"person_id"?: string | null,"poll_failing_since"?: string | null,"poll_leased_until"?: string | null,"ramp_at"?: string | null,"ramp_cap"?: number,"ramp_held"?: string | null,"readable"?: boolean,"resumed_at"?: string | null,"resync_after"?: string | null,"resync_page"?: string | null,"signals"?: Json | null,"slowed_reason"?: string | null,"slowed_until"?: string | null,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "address"?: string | null,"backlog_pending"?: boolean,"backlog_since"?: string | null,"cap_today"?: number,"client_id"?: number,"connected_at"?: string | null,"connected_by"?: string | null,"created_at"?: string,"domain_id"?: number,"first_name"?: string,"google_warning_at"?: string | null,"health_checked_at"?: string | null,"history_id"?: string | null,"id"?: never,"last_name"?: string,"last_poll_at"?: string | null,"last_send_at"?: string | null,"paused_at"?: string | null,"paused_kind"?: string | null,"paused_reason"?: string | null,"person_id"?: string | null,"poll_failing_since"?: string | null,"poll_leased_until"?: string | null,"ramp_at"?: string | null,"ramp_cap"?: number,"ramp_held"?: string | null,"readable"?: boolean,"resumed_at"?: string | null,"resync_after"?: string | null,"resync_page"?: string | null,"signals"?: Json | null,"slowed_reason"?: string | null,"slowed_until"?: string | null,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sender_mailboxes_client_id_domain_id_fkey"
      columns: ["client_id","domain_id"]
isOneToOne: false
      referencedRelation: "sender_domains"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "sender_mailboxes_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"services": {
                  Row: {
                    "active": boolean,"client_id": number,"created_at": string,"deposit_cents": number | null,"deposit_percent_bp": number | null,"description": string | null,"duration_min": number,"id": number,"name": string,"price_cents": number | null,"sort": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"client_id": number,"created_at"?: string,"deposit_cents"?: number | null,"deposit_percent_bp"?: number | null,"description"?: string | null,"duration_min": number,"id"?: never,"name": string,"price_cents"?: number | null,"sort"?: number,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"client_id"?: number,"created_at"?: string,"deposit_cents"?: number | null,"deposit_percent_bp"?: number | null,"description"?: string | null,"duration_min"?: number,"id"?: never,"name"?: string,"price_cents"?: number | null,"sort"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "services_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"signing_bulk_items": {
                  Row: {
                    "attempts": number,"bulk_id": number,"client_id": number,"contact_id": number | null,"created_at": string,"id": number,"locked_until": string | null,"not_before": string,"reason": string | null,"request_id": number | null,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"bulk_id": number,"client_id": number,"contact_id"?: number | null,"created_at"?: string,"id"?: never,"locked_until"?: string | null,"not_before"?: string,"reason"?: string | null,"request_id"?: number | null,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "attempts"?: number,"bulk_id"?: number,"client_id"?: number,"contact_id"?: number | null,"created_at"?: string,"id"?: never,"locked_until"?: string | null,"not_before"?: string,"reason"?: string | null,"request_id"?: number | null,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "signing_bulk_items_client_id_bulk_id_fkey"
      columns: ["client_id","bulk_id"]
isOneToOne: false
      referencedRelation: "signing_bulk_sends"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "signing_bulk_items_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "signing_bulk_items_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "signing_bulk_items_client_id_request_id_fkey"
      columns: ["client_id","request_id"]
isOneToOne: false
      referencedRelation: "signing_requests"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"signing_bulk_sends": {
                  Row: {
                    "client_id": number,"created_at": string,"created_by": string | null,"id": number,"paused_at": string | null,"selection_label": string,"send_window": Json | null,"template_id": number,"title": string,"total": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"paused_at"?: string | null,"selection_label": string,"send_window"?: Json | null,"template_id": number,"title": string,"total": number,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"paused_at"?: string | null,"selection_label"?: string,"send_window"?: Json | null,"template_id"?: number,"title"?: string,"total"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "signing_bulk_sends_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "signing_bulk_sends_client_id_template_id_fkey"
      columns: ["client_id","template_id"]
isOneToOne: false
      referencedRelation: "signing_templates"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"signing_copies": {
                  Row: {
                    "client_id": number,"created_at": string,"email": string,"expires_at": string | null,"id": number,"message_id": number | null,"name": string | null,"position": number,"request_id": number,"sent_at": string | null,"token_hash": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"email": string,"expires_at"?: string | null,"id"?: never,"message_id"?: number | null,"name"?: string | null,"position": number,"request_id": number,"sent_at"?: string | null,"token_hash"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"email"?: string,"expires_at"?: string | null,"id"?: never,"message_id"?: number | null,"name"?: string | null,"position"?: number,"request_id"?: number,"sent_at"?: string | null,"token_hash"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "signing_copies_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "signing_copies_client_id_message_id_fkey"
      columns: ["client_id","message_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "signing_copies_client_id_request_id_fkey"
      columns: ["client_id","request_id"]
isOneToOne: false
      referencedRelation: "signing_requests"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"signing_events": {
                  Row: {
                    "at": string,"chain_seq": number,"client_id": number,"created_at": string,"detail": NonNullable<Json>,"email": string | null,"id": number,"ip": string | null,"kind": string,"prev_sha256": string | null,"request_id": number,"sha256": string,"signer_id": number,"updated_at": string,"user_agent": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "at"?: string,"chain_seq": number,"client_id": number,"created_at"?: string,"detail"?: NonNullable<Json>,"email"?: string | null,"id"?: never,"ip"?: string | null,"kind": string,"prev_sha256"?: string | null,"request_id": number,"sha256": string,"signer_id": number,"updated_at"?: string,"user_agent"?: string | null
                  }
                  Update: {
                    "at"?: string,"chain_seq"?: number,"client_id"?: number,"created_at"?: string,"detail"?: NonNullable<Json>,"email"?: string | null,"id"?: never,"ip"?: string | null,"kind"?: string,"prev_sha256"?: string | null,"request_id"?: number,"sha256"?: string,"signer_id"?: number,"updated_at"?: string,"user_agent"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "signing_events_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "signing_events_client_id_signer_id_fkey"
      columns: ["client_id","signer_id"]
isOneToOne: false
      referencedRelation: "signing_signers"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"signing_fields": {
                  Row: {
                    "client_id": number,"created_at": string,"filled_at": string | null,"h": number,"id": number,"kind": string,"label": string | null,"options": Json | null,"page": number,"prefill": string | null,"request_id": number | null,"required": boolean,"signer_position": number,"template_id": number | null,"updated_at": string,"value": string | null,"w": number,"x": number,"y": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"filled_at"?: string | null,"h": number,"id"?: never,"kind": string,"label"?: string | null,"options"?: Json | null,"page": number,"prefill"?: string | null,"request_id"?: number | null,"required"?: boolean,"signer_position": number,"template_id"?: number | null,"updated_at"?: string,"value"?: string | null,"w": number,"x": number,"y": number
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"filled_at"?: string | null,"h"?: number,"id"?: never,"kind"?: string,"label"?: string | null,"options"?: Json | null,"page"?: number,"prefill"?: string | null,"request_id"?: number | null,"required"?: boolean,"signer_position"?: number,"template_id"?: number | null,"updated_at"?: string,"value"?: string | null,"w"?: number,"x"?: number,"y"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "signing_fields_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "signing_fields_client_id_request_id_fkey"
      columns: ["client_id","request_id"]
isOneToOne: false
      referencedRelation: "signing_requests"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "signing_fields_client_id_template_id_fkey"
      columns: ["client_id","template_id"]
isOneToOne: false
      referencedRelation: "signing_templates"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"signing_requests": {
                  Row: {
                    "answers_sha256": string | null,"client_id": number,"contact_id": number | null,"created_at": string,"engine_key": string | null,"expires_in_days": number,"id": number,"opportunity_id": number | null,"original_document_id": number,"original_sha256": string,"page_count": number,"purpose": string | null,"remind_every_days": number,"sealed": boolean,"sent_at": string,"sent_by": string | null,"signed_at": string | null,"signed_document_id": number | null,"signed_sha256": string | null,"source": string,"status": string,"template_id": number | null,"title": string,"updated_at": string,"voided_reason": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "answers_sha256"?: string | null,"client_id": number,"contact_id"?: number | null,"created_at"?: string,"engine_key"?: string | null,"expires_in_days"?: number,"id"?: never,"opportunity_id"?: number | null,"original_document_id": number,"original_sha256": string,"page_count": number,"purpose"?: string | null,"remind_every_days"?: number,"sealed"?: boolean,"sent_at"?: string,"sent_by"?: string | null,"signed_at"?: string | null,"signed_document_id"?: number | null,"signed_sha256"?: string | null,"source": string,"status"?: string,"template_id"?: number | null,"title": string,"updated_at"?: string,"voided_reason"?: string | null
                  }
                  Update: {
                    "answers_sha256"?: string | null,"client_id"?: number,"contact_id"?: number | null,"created_at"?: string,"engine_key"?: string | null,"expires_in_days"?: number,"id"?: never,"opportunity_id"?: number | null,"original_document_id"?: number,"original_sha256"?: string,"page_count"?: number,"purpose"?: string | null,"remind_every_days"?: number,"sealed"?: boolean,"sent_at"?: string,"sent_by"?: string | null,"signed_at"?: string | null,"signed_document_id"?: number | null,"signed_sha256"?: string | null,"source"?: string,"status"?: string,"template_id"?: number | null,"title"?: string,"updated_at"?: string,"voided_reason"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "signing_requests_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "signing_requests_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "signing_requests_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "signing_requests_client_id_original_document_id_fkey"
      columns: ["client_id","original_document_id"]
isOneToOne: false
      referencedRelation: "vault_documents"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "signing_requests_client_id_signed_document_id_fkey"
      columns: ["client_id","signed_document_id"]
isOneToOne: false
      referencedRelation: "vault_documents"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "signing_requests_client_id_template_id_fkey"
      columns: ["client_id","template_id"]
isOneToOne: false
      referencedRelation: "signing_templates"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"signing_signers": {
                  Row: {
                    "client_id": number,"contact_id": number | null,"created_at": string,"declined_reason": string | null,"email": string | null,"expires_at": string | null,"id": number,"in_person_expires_at": string | null,"in_person_host": string | null,"in_person_token_hash": string | null,"last_reminded_at": string | null,"method": string | null,"name": string | null,"position": number,"reminders_sent": number,"request_id": number,"role": string | null,"signature_document_id": number | null,"signed_at": string | null,"signed_name": string | null,"signing_group": number,"status": string,"token_hash": string | null,"updated_at": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"contact_id"?: number | null,"created_at"?: string,"declined_reason"?: string | null,"email"?: string | null,"expires_at"?: string | null,"id"?: never,"in_person_expires_at"?: string | null,"in_person_host"?: string | null,"in_person_token_hash"?: string | null,"last_reminded_at"?: string | null,"method"?: string | null,"name"?: string | null,"position"?: number,"reminders_sent"?: number,"request_id": number,"role"?: string | null,"signature_document_id"?: number | null,"signed_at"?: string | null,"signed_name"?: string | null,"signing_group"?: number,"status"?: string,"token_hash"?: string | null,"updated_at"?: string,"user_id"?: string | null
                  }
                  Update: {
                    "client_id"?: number,"contact_id"?: number | null,"created_at"?: string,"declined_reason"?: string | null,"email"?: string | null,"expires_at"?: string | null,"id"?: never,"in_person_expires_at"?: string | null,"in_person_host"?: string | null,"in_person_token_hash"?: string | null,"last_reminded_at"?: string | null,"method"?: string | null,"name"?: string | null,"position"?: number,"reminders_sent"?: number,"request_id"?: number,"role"?: string | null,"signature_document_id"?: number | null,"signed_at"?: string | null,"signed_name"?: string | null,"signing_group"?: number,"status"?: string,"token_hash"?: string | null,"updated_at"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "signing_signers_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "signing_signers_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "signing_signers_client_id_request_id_fkey"
      columns: ["client_id","request_id"]
isOneToOne: false
      referencedRelation: "signing_requests"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "signing_signers_client_id_signature_document_id_fkey"
      columns: ["client_id","signature_document_id"]
isOneToOne: false
      referencedRelation: "vault_documents"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"signing_template_contents": {
                  Row: {
                    "client_id": number,"content": NonNullable<Json>,"created_at": string,"logo": string | null,"template_id": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"content": NonNullable<Json>,"created_at"?: string,"logo"?: string | null,"template_id": number,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"content"?: NonNullable<Json>,"created_at"?: string,"logo"?: string | null,"template_id"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "signing_template_contents_client_id_template_id_fkey"
      columns: ["client_id","template_id"]
isOneToOne: false
      referencedRelation: "signing_templates"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"signing_templates": {
                  Row: {
                    "archived_at": string | null,"client_id": number,"created_at": string,"document_id": number,"expires_in_days": number,"id": number,"name": string,"original_sha256": string,"page_count": number,"remind_every_days": number,"revision": number,"roles": NonNullable<Json>,"title": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"client_id": number,"created_at"?: string,"document_id": number,"expires_in_days"?: number,"id"?: never,"name": string,"original_sha256": string,"page_count": number,"remind_every_days"?: number,"revision"?: number,"roles": NonNullable<Json>,"title": string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "archived_at"?: string | null,"client_id"?: number,"created_at"?: string,"document_id"?: number,"expires_in_days"?: number,"id"?: never,"name"?: string,"original_sha256"?: string,"page_count"?: number,"remind_every_days"?: number,"revision"?: number,"roles"?: NonNullable<Json>,"title"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "signing_templates_client_id_document_id_fkey"
      columns: ["client_id","document_id"]
isOneToOne: false
      referencedRelation: "vault_documents"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "signing_templates_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"signing_written_files": {
                  Row: {
                    "client_id": number,"created_at": string,"document_id": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"document_id": number,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"document_id"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "signing_written_files_client_id_document_id_fkey"
      columns: ["client_id","document_id"]
isOneToOne: false
      referencedRelation: "vault_documents"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"snippets": {
                  Row: {
                    "body": string,"channel": string,"client_id": number,"created_at": string,"created_by": string | null,"folder": string | null,"id": number,"name": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"channel"?: string,"client_id": number,"created_at"?: string,"created_by"?: string | null,"folder"?: string | null,"id"?: never,"name": string,"updated_at"?: string
                  }
                  Update: {
                    "body"?: string,"channel"?: string,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"folder"?: string | null,"id"?: never,"name"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "snippets_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"state_rules": {
                  Row: {
                    "agency_id": number,"broker_registration": boolean,"created_at": string,"disclosure_by": string | null,"id": number,"last_verified_on": string,"law": string,"max_amount_cents": number | null,"max_inclusive": boolean | null,"notes": string | null,"products": (string)[],"retention_years": number | null,"source_url": string,"state": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agency_id": number,"broker_registration": boolean,"created_at"?: string,"disclosure_by"?: string | null,"id"?: never,"last_verified_on": string,"law": string,"max_amount_cents"?: number | null,"max_inclusive"?: boolean | null,"notes"?: string | null,"products": (string)[],"retention_years"?: number | null,"source_url": string,"state": string,"updated_at"?: string
                  }
                  Update: {
                    "agency_id"?: number,"broker_registration"?: boolean,"created_at"?: string,"disclosure_by"?: string | null,"id"?: never,"last_verified_on"?: string,"law"?: string,"max_amount_cents"?: number | null,"max_inclusive"?: boolean | null,"notes"?: string | null,"products"?: (string)[],"retention_years"?: number | null,"source_url"?: string,"state"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "state_rules_agency_id_fkey"
      columns: ["agency_id"]
isOneToOne: false
      referencedRelation: "agencies"
      referencedColumns: ["id"]
    }
                  ]
                },"statement_figures": {
                  Row: {
                    "client_id": number,"confirmed_at": string,"confirmed_by": string | null,"corrected": boolean,"created_at": string,"id": number,"key": string,"note": string | null,"opportunity_id": number,"proposed": number | null,"read_ids": (number)[],"updated_at": string,"value": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"confirmed_at"?: string,"confirmed_by"?: string | null,"corrected": boolean,"created_at"?: string,"id"?: never,"key": string,"note"?: string | null,"opportunity_id": number,"proposed"?: number | null,"read_ids"?: (number)[],"updated_at"?: string,"value": number
                  }
                  Update: {
                    "client_id"?: number,"confirmed_at"?: string,"confirmed_by"?: string | null,"corrected"?: boolean,"created_at"?: string,"id"?: never,"key"?: string,"note"?: string | null,"opportunity_id"?: number,"proposed"?: number | null,"read_ids"?: (number)[],"updated_at"?: string,"value"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "statement_figures_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "statement_figures_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"statement_flags": {
                  Row: {
                    "client_id": number,"created_at": string,"detail": string,"id": number,"kind": string,"page": number | null,"read_id": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"detail": string,"id"?: never,"kind": string,"page"?: number | null,"read_id": number,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"detail"?: string,"id"?: never,"kind"?: string,"page"?: number | null,"read_id"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "statement_flags_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "statement_flags_client_id_read_id_fkey"
      columns: ["client_id","read_id"]
isOneToOne: false
      referencedRelation: "statement_reads"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"statement_periods": {
                  Row: {
                    "account_last4": string | null,"balance_days": number,"balance_pages": (number)[],"balance_sum_cents": number,"beginning_cents": number | null,"beginning_page": number | null,"client_id": number,"created_at": string,"deposits_cents": number | null,"deposits_page": number | null,"ending_cents": number | null,"ending_page": number | null,"id": number,"lowest_balance_cents": number | null,"negative_dates": (string)[],"negative_pages": (number)[],"non_sales_cents": number,"non_sales_pages": (number)[],"nsf_dates": (string)[],"nsf_pages": (number)[],"opportunity_id": number,"period_end": string,"period_start": string,"positions": NonNullable<Json>,"read_id": number,"unread_pages": (number)[],"updated_at": string,"withdrawals_cents": number | null,"withdrawals_page": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "account_last4"?: string | null,"balance_days"?: number,"balance_pages"?: (number)[],"balance_sum_cents"?: number,"beginning_cents"?: number | null,"beginning_page"?: number | null,"client_id": number,"created_at"?: string,"deposits_cents"?: number | null,"deposits_page"?: number | null,"ending_cents"?: number | null,"ending_page"?: number | null,"id"?: never,"lowest_balance_cents"?: number | null,"negative_dates"?: (string)[],"negative_pages"?: (number)[],"non_sales_cents"?: number,"non_sales_pages"?: (number)[],"nsf_dates"?: (string)[],"nsf_pages"?: (number)[],"opportunity_id": number,"period_end": string,"period_start": string,"positions"?: NonNullable<Json>,"read_id": number,"unread_pages"?: (number)[],"updated_at"?: string,"withdrawals_cents"?: number | null,"withdrawals_page"?: number | null
                  }
                  Update: {
                    "account_last4"?: string | null,"balance_days"?: number,"balance_pages"?: (number)[],"balance_sum_cents"?: number,"beginning_cents"?: number | null,"beginning_page"?: number | null,"client_id"?: number,"created_at"?: string,"deposits_cents"?: number | null,"deposits_page"?: number | null,"ending_cents"?: number | null,"ending_page"?: number | null,"id"?: never,"lowest_balance_cents"?: number | null,"negative_dates"?: (string)[],"negative_pages"?: (number)[],"non_sales_cents"?: number,"non_sales_pages"?: (number)[],"nsf_dates"?: (string)[],"nsf_pages"?: (number)[],"opportunity_id"?: number,"period_end"?: string,"period_start"?: string,"positions"?: NonNullable<Json>,"read_id"?: number,"unread_pages"?: (number)[],"updated_at"?: string,"withdrawals_cents"?: number | null,"withdrawals_page"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "statement_periods_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "statement_periods_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "statement_periods_client_id_read_id_fkey"
      columns: ["client_id","read_id"]
isOneToOne: false
      referencedRelation: "statement_reads"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"statement_reads": {
                  Row: {
                    "attempts": number,"client_id": number,"cost_estimated": boolean,"cost_microcents": number,"created_at": string,"discarded_at": string | null,"error_code": string | null,"file_sha256": string | null,"id": number,"input_tokens": number,"locked_until": string | null,"lost": number,"model": string | null,"opportunity_id": number,"output_tokens": number,"page_count": number | null,"pages_scanned": (number)[],"read_at": string | null,"reader": string,"requested_at": string,"requested_by": string | null,"status": string,"updated_at": string,"vault_document_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"client_id": number,"cost_estimated"?: boolean,"cost_microcents"?: number,"created_at"?: string,"discarded_at"?: string | null,"error_code"?: string | null,"file_sha256"?: string | null,"id"?: never,"input_tokens"?: number,"locked_until"?: string | null,"lost"?: number,"model"?: string | null,"opportunity_id": number,"output_tokens"?: number,"page_count"?: number | null,"pages_scanned"?: (number)[],"read_at"?: string | null,"reader"?: string,"requested_at"?: string,"requested_by"?: string | null,"status"?: string,"updated_at"?: string,"vault_document_id": number
                  }
                  Update: {
                    "attempts"?: number,"client_id"?: number,"cost_estimated"?: boolean,"cost_microcents"?: number,"created_at"?: string,"discarded_at"?: string | null,"error_code"?: string | null,"file_sha256"?: string | null,"id"?: never,"input_tokens"?: number,"locked_until"?: string | null,"lost"?: number,"model"?: string | null,"opportunity_id"?: number,"output_tokens"?: number,"page_count"?: number | null,"pages_scanned"?: (number)[],"read_at"?: string | null,"reader"?: string,"requested_at"?: string,"requested_by"?: string | null,"status"?: string,"updated_at"?: string,"vault_document_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "statement_reads_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "statement_reads_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "statement_reads_client_id_vault_document_id_fkey"
      columns: ["client_id","vault_document_id"]
isOneToOne: false
      referencedRelation: "vault_documents"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"step_runs": {
                  Row: {
                    "attempt": number,"client_id": number,"created_at": string,"enrollment_id": number,"error_code": string | null,"id": number,"lease_until": string | null,"message_id": number | null,"node_id": string,"provider": string | null,"provider_ref": string | null,"status": string,"tag_when_sent": string | null,"updated_at": string,"visit_no": number
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt"?: number,"client_id": number,"created_at"?: string,"enrollment_id": number,"error_code"?: string | null,"id"?: never,"lease_until"?: string | null,"message_id"?: number | null,"node_id": string,"provider"?: string | null,"provider_ref"?: string | null,"status": string,"tag_when_sent"?: string | null,"updated_at"?: string,"visit_no": number
                  }
                  Update: {
                    "attempt"?: number,"client_id"?: number,"created_at"?: string,"enrollment_id"?: number,"error_code"?: string | null,"id"?: never,"lease_until"?: string | null,"message_id"?: number | null,"node_id"?: string,"provider"?: string | null,"provider_ref"?: string | null,"status"?: string,"tag_when_sent"?: string | null,"updated_at"?: string,"visit_no"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "step_runs_client_id_enrollment_id_fkey"
      columns: ["client_id","enrollment_id"]
isOneToOne: false
      referencedRelation: "enrollments"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "step_runs_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"submission_stips": {
                  Row: {
                    "client_id": number,"created_at": string,"due_on": string | null,"id": number,"item_key": string | null,"phase": string,"requested_on": string,"shared_request_id": number | null,"status": string,"submission_id": number,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"due_on"?: string | null,"id"?: never,"item_key"?: string | null,"phase"?: string,"requested_on"?: string,"shared_request_id"?: number | null,"status"?: string,"submission_id": number,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"due_on"?: string | null,"id"?: never,"item_key"?: string | null,"phase"?: string,"requested_on"?: string,"shared_request_id"?: number | null,"status"?: string,"submission_id"?: number,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "submission_stips_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "submission_stips_client_id_submission_id_fkey"
      columns: ["client_id","submission_id"]
isOneToOne: false
      referencedRelation: "submissions"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"submissions": {
                  Row: {
                    "authorization_ids": (number)[],"channel": string,"client_id": number,"created_at": string,"decided_at": string | null,"decline_code": string | null,"document_ids": (number)[],"field_keys": (string)[],"follow_up_due_at": string | null,"follow_up_task_id": number | null,"funded_at": string | null,"id": number,"issuer": string | null,"lender_id": number,"offer_at": string | null,"opportunity_id": number,"packaged_at": string,"product": string,"stacking_ack_at": string | null,"stacking_ack_by": string | null,"status": string,"submitted_at": string | null,"submitted_by": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "authorization_ids": (number)[],"channel"?: string,"client_id": number,"created_at"?: string,"decided_at"?: string | null,"decline_code"?: string | null,"document_ids"?: (number)[],"field_keys"?: (string)[],"follow_up_due_at"?: string | null,"follow_up_task_id"?: number | null,"funded_at"?: string | null,"id"?: never,"issuer"?: string | null,"lender_id": number,"offer_at"?: string | null,"opportunity_id": number,"packaged_at"?: string,"product": string,"stacking_ack_at"?: string | null,"stacking_ack_by"?: string | null,"status"?: string,"submitted_at"?: string | null,"submitted_by"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "authorization_ids"?: (number)[],"channel"?: string,"client_id"?: number,"created_at"?: string,"decided_at"?: string | null,"decline_code"?: string | null,"document_ids"?: (number)[],"field_keys"?: (string)[],"follow_up_due_at"?: string | null,"follow_up_task_id"?: number | null,"funded_at"?: string | null,"id"?: never,"issuer"?: string | null,"lender_id"?: number,"offer_at"?: string | null,"opportunity_id"?: number,"packaged_at"?: string,"product"?: string,"stacking_ack_at"?: string | null,"stacking_ack_by"?: string | null,"status"?: string,"submitted_at"?: string | null,"submitted_by"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "submissions_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "submissions_client_id_follow_up_task_id_fkey"
      columns: ["client_id","follow_up_task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "submissions_client_id_lender_id_fkey"
      columns: ["client_id","lender_id"]
isOneToOne: false
      referencedRelation: "lenders"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "submissions_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"subscriptions": {
                  Row: {
                    "amount_cents": number,"amount_varies": boolean,"cancel_at_period_end": boolean,"canceled_at": string | null,"client_id": number,"contact_id": number | null,"created_at": string,"description": string | null,"id": number,"interval": string,"interval_count": number,"next_charge_on": string | null,"plan_ref": string | null,"provider": string,"provider_customer_id": string | null,"provider_started_at": string | null,"provider_subscription_id": string,"reminded_for": string | null,"started_at": string | null,"status": string,"synced_at": string | null,"trial_ends_on": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_cents": number,"amount_varies"?: boolean,"cancel_at_period_end"?: boolean,"canceled_at"?: string | null,"client_id": number,"contact_id"?: number | null,"created_at"?: string,"description"?: string | null,"id"?: never,"interval": string,"interval_count"?: number,"next_charge_on"?: string | null,"plan_ref"?: string | null,"provider": string,"provider_customer_id"?: string | null,"provider_started_at"?: string | null,"provider_subscription_id": string,"reminded_for"?: string | null,"started_at"?: string | null,"status": string,"synced_at"?: string | null,"trial_ends_on"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "amount_cents"?: number,"amount_varies"?: boolean,"cancel_at_period_end"?: boolean,"canceled_at"?: string | null,"client_id"?: number,"contact_id"?: number | null,"created_at"?: string,"description"?: string | null,"id"?: never,"interval"?: string,"interval_count"?: number,"next_charge_on"?: string | null,"plan_ref"?: string | null,"provider"?: string,"provider_customer_id"?: string | null,"provider_started_at"?: string | null,"provider_subscription_id"?: string,"reminded_for"?: string | null,"started_at"?: string | null,"status"?: string,"synced_at"?: string | null,"trial_ends_on"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "subscriptions_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "subscriptions_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"sync_errors": {
                  Row: {
                    "client_id": number,"created_at": string,"id": number,"job_id": number,"message": string,"record_id": string | null,"record_type": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"id"?: never,"job_id": number,"message": string,"record_id"?: string | null,"record_type": string,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"id"?: never,"job_id"?: number,"message"?: string,"record_id"?: string | null,"record_type"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sync_errors_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sync_errors_client_id_job_id_fkey"
      columns: ["client_id","job_id"]
isOneToOne: false
      referencedRelation: "sync_jobs"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"sync_jobs": {
                  Row: {
                    "client_id": number,"counts": NonNullable<Json>,"created_at": string,"created_by": string | null,"cursor": Json | null,"direction": string,"error": string | null,"failures": number,"finished_at": string | null,"id": number,"last_batch_at": string | null,"locked_until": string | null,"mode": string,"started_at": string | null,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"counts"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"cursor"?: Json | null,"direction": string,"error"?: string | null,"failures"?: number,"finished_at"?: string | null,"id"?: never,"last_batch_at"?: string | null,"locked_until"?: string | null,"mode": string,"started_at"?: string | null,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"counts"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"cursor"?: Json | null,"direction"?: string,"error"?: string | null,"failures"?: number,"finished_at"?: string | null,"id"?: never,"last_batch_at"?: string | null,"locked_until"?: string | null,"mode"?: string,"started_at"?: string | null,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sync_jobs_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"sync_map": {
                  Row: {
                    "client_id": number,"created_at": string,"ghl_id": string,"id": number,"local_id": number,"record_type": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"ghl_id": string,"id"?: never,"local_id": number,"record_type": string,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"ghl_id"?: string,"id"?: never,"local_id"?: number,"record_type"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sync_map_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"tasks": {
                  Row: {
                    "assignee_user_id": string | null,"checklist_item": number | null,"checklist_stage_id": number | null,"client_id": number,"contact_id": number | null,"created_at": string,"description": string | null,"done_at": string | null,"due_at": string | null,"engine_key": string | null,"id": number,"opportunity_id": number | null,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assignee_user_id"?: string | null,"checklist_item"?: number | null,"checklist_stage_id"?: number | null,"client_id": number,"contact_id"?: number | null,"created_at"?: string,"description"?: string | null,"done_at"?: string | null,"due_at"?: string | null,"engine_key"?: string | null,"id"?: never,"opportunity_id"?: number | null,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "assignee_user_id"?: string | null,"checklist_item"?: number | null,"checklist_stage_id"?: number | null,"client_id"?: number,"contact_id"?: number | null,"created_at"?: string,"description"?: string | null,"done_at"?: string | null,"due_at"?: string | null,"engine_key"?: string | null,"id"?: never,"opportunity_id"?: number | null,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tasks_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "tasks_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tasks_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"tradeline_reports": {
                  Row: {
                    "bureau": string,"client_id": number,"created_at": string,"id": number,"seen_on": string,"source_note": string | null,"tradeline_id": number,"updated_at": string,"vault_document_id": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "bureau": string,"client_id": number,"created_at"?: string,"id"?: never,"seen_on": string,"source_note"?: string | null,"tradeline_id": number,"updated_at"?: string,"vault_document_id"?: number | null
                  }
                  Update: {
                    "bureau"?: string,"client_id"?: number,"created_at"?: string,"id"?: never,"seen_on"?: string,"source_note"?: string | null,"tradeline_id"?: number,"updated_at"?: string,"vault_document_id"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "tradeline_reports_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tradeline_reports_client_id_tradeline_id_fkey"
      columns: ["client_id","tradeline_id"]
isOneToOne: false
      referencedRelation: "tradelines"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "tradeline_reports_client_id_vault_document_id_fkey"
      columns: ["client_id","vault_document_id"]
isOneToOne: false
      referencedRelation: "vault_documents"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"tradelines": {
                  Row: {
                    "applied_on": string | null,"approved_on": string | null,"check_task_id": number | null,"claim_source": string | null,"claimed_bureaus": (string)[],"client_id": number,"created_at": string,"due_on": string | null,"fee_cents": number | null,"id": number,"limit_cents": number | null,"opportunity_id": number,"paid_on": string | null,"renewal_on": string | null,"terms": string | null,"type": string,"updated_at": string,"vendor": string
                  }
                  ComputedFields: never
                  Insert: {
                    "applied_on"?: string | null,"approved_on"?: string | null,"check_task_id"?: number | null,"claim_source"?: string | null,"claimed_bureaus"?: (string)[],"client_id": number,"created_at"?: string,"due_on"?: string | null,"fee_cents"?: number | null,"id"?: never,"limit_cents"?: number | null,"opportunity_id": number,"paid_on"?: string | null,"renewal_on"?: string | null,"terms"?: string | null,"type": string,"updated_at"?: string,"vendor": string
                  }
                  Update: {
                    "applied_on"?: string | null,"approved_on"?: string | null,"check_task_id"?: number | null,"claim_source"?: string | null,"claimed_bureaus"?: (string)[],"client_id"?: number,"created_at"?: string,"due_on"?: string | null,"fee_cents"?: number | null,"id"?: never,"limit_cents"?: number | null,"opportunity_id"?: number,"paid_on"?: string | null,"renewal_on"?: string | null,"terms"?: string | null,"type"?: string,"updated_at"?: string,"vendor"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tradelines_client_id_check_task_id_fkey"
      columns: ["client_id","check_task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "tradelines_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tradelines_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"usage_counters": {
                  Row: {
                    "client_id": number,"created_at": string,"metric": string,"month": string,"updated_at": string,"used": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"metric": string,"month": string,"updated_at"?: string,"used"?: number
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"metric"?: string,"month"?: string,"updated_at"?: string,"used"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "usage_counters_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"user_alert_settings": {
                  Row: {
                    "created_at": string,"email_kinds": (string)[],"others": boolean,"sms_kinds": (string)[],"updated_at": string,"user_id": string,"verified_at": string | null,"verified_cell": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"email_kinds"?: (string)[],"others"?: boolean,"sms_kinds"?: (string)[],"updated_at"?: string,"user_id"?: string,"verified_at"?: string | null,"verified_cell"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"email_kinds"?: (string)[],"others"?: boolean,"sms_kinds"?: (string)[],"updated_at"?: string,"user_id"?: string,"verified_at"?: string | null,"verified_cell"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"user_call_settings": {
                  Row: {
                    "cell_e164": string | null,"created_at": string,"mode": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cell_e164"?: string | null,"created_at"?: string,"mode"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "cell_e164"?: string | null,"created_at"?: string,"mode"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"vault_access_log": {
                  Row: {
                    "action": string,"client_id": number,"created_at": string,"id": number,"item_id": number,"item_kind": string,"reason": string | null,"reason_text": string | null,"refusal": string | null,"source": string | null,"updated_at": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"client_id": number,"created_at"?: string,"id"?: never,"item_id": number,"item_kind": string,"reason"?: string | null,"reason_text"?: string | null,"refusal"?: string | null,"source"?: string | null,"updated_at"?: string,"user_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"client_id"?: number,"created_at"?: string,"id"?: never,"item_id"?: number,"item_kind"?: string,"reason"?: string | null,"reason_text"?: string | null,"refusal"?: string | null,"source"?: string | null,"updated_at"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"vault_documents": {
                  Row: {
                    "class": string,"client_id": number,"company_id": number | null,"contact_id": number | null,"created_at": string,"disposed_at": string | null,"doc_date": string | null,"file_name": string,"id": number,"legal_hold": boolean,"lender_id": number | null,"mime": string,"opportunity_id": number | null,"received_on": string | null,"retain_until": string | null,"size_bytes": number,"source": string,"status": string,"storage_path": string,"updated_at": string,"uploaded_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "class": string,"client_id": number,"company_id"?: number | null,"contact_id"?: number | null,"created_at"?: string,"disposed_at"?: string | null,"doc_date"?: string | null,"file_name": string,"id"?: never,"legal_hold"?: boolean,"lender_id"?: number | null,"mime": string,"opportunity_id"?: number | null,"received_on"?: string | null,"retain_until"?: string | null,"size_bytes": number,"source": string,"status"?: string,"storage_path": string,"updated_at"?: string,"uploaded_by"?: string | null
                  }
                  Update: {
                    "class"?: string,"client_id"?: number,"company_id"?: number | null,"contact_id"?: number | null,"created_at"?: string,"disposed_at"?: string | null,"doc_date"?: string | null,"file_name"?: string,"id"?: never,"legal_hold"?: boolean,"lender_id"?: number | null,"mime"?: string,"opportunity_id"?: number | null,"received_on"?: string | null,"retain_until"?: string | null,"size_bytes"?: number,"source"?: string,"status"?: string,"storage_path"?: string,"updated_at"?: string,"uploaded_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "vault_documents_client_id_company_id_fkey"
      columns: ["client_id","company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "vault_documents_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "vault_documents_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vault_documents_client_id_lender_id_fkey"
      columns: ["client_id","lender_id"]
isOneToOne: false
      referencedRelation: "lenders"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "vault_documents_client_id_opportunity_id_fkey"
      columns: ["client_id","opportunity_id"]
isOneToOne: false
      referencedRelation: "opportunities"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"vault_value_reviews": {
                  Row: {
                    "ciphertext": string,"client_id": number,"contact_id": number,"created_at": string,"id": number,"kek_version": string,"kind": string,"last4": string,"link_id": number | null,"received_at": string,"updated_at": string,"wrapped_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ciphertext": string,"client_id": number,"contact_id": number,"created_at"?: string,"id"?: never,"kek_version": string,"kind": string,"last4": string,"link_id"?: number | null,"received_at"?: string,"updated_at"?: string,"wrapped_key": string
                  }
                  Update: {
                    "ciphertext"?: string,"client_id"?: number,"contact_id"?: number,"created_at"?: string,"id"?: never,"kek_version"?: string,"kind"?: string,"last4"?: string,"link_id"?: number | null,"received_at"?: string,"updated_at"?: string,"wrapped_key"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "vault_value_reviews_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "vault_value_reviews_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vault_value_reviews_client_id_link_id_fkey"
      columns: ["client_id","link_id"]
isOneToOne: false
      referencedRelation: "document_links"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"vault_values": {
                  Row: {
                    "client_id": number,"contact_id": number | null,"created_at": string,"disposed_at": string | null,"id": number,"kind": string,"last4": string,"legal_hold": boolean,"received_on": string | null,"retain_until": string | null,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"contact_id"?: number | null,"created_at"?: string,"disposed_at"?: string | null,"id"?: never,"kind": string,"last4": string,"legal_hold"?: boolean,"received_on"?: string | null,"retain_until"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "client_id"?: number,"contact_id"?: number | null,"created_at"?: string,"disposed_at"?: string | null,"id"?: never,"kind"?: string,"last4"?: string,"legal_hold"?: boolean,"received_on"?: string | null,"retain_until"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "vault_values_client_id_contact_id_fkey"
      columns: ["client_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["client_id","id"]
    },{
      foreignKeyName: "vault_values_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"webhook_endpoints": {
                  Row: {
                    "auth_mode": string,"client_id": number,"created_at": string,"direction": string,"enabled": boolean,"field_list": (string)[],"header_name": string | null,"id": number,"id_path": string | null,"last_delivery_at": string | null,"last_status": number | null,"lead_source": boolean,"mapping": NonNullable<Json>,"name": string,"payload_key_path": string | null,"preset": string | null,"public_id": string | null,"updated_at": string,"url": string | null,"url_domain": string | null,"vault_secret_name": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "auth_mode"?: string,"client_id": number,"created_at"?: string,"direction": string,"enabled"?: boolean,"field_list"?: (string)[],"header_name"?: string | null,"id"?: never,"id_path"?: string | null,"last_delivery_at"?: string | null,"last_status"?: number | null,"lead_source"?: boolean,"mapping"?: NonNullable<Json>,"name": string,"payload_key_path"?: string | null,"preset"?: string | null,"public_id"?: string | null,"updated_at"?: string,"url"?: string | null,"url_domain"?: never,"vault_secret_name"?: string | null
                  }
                  Update: {
                    "auth_mode"?: string,"client_id"?: number,"created_at"?: string,"direction"?: string,"enabled"?: boolean,"field_list"?: (string)[],"header_name"?: string | null,"id"?: never,"id_path"?: string | null,"last_delivery_at"?: string | null,"last_status"?: number | null,"lead_source"?: boolean,"mapping"?: NonNullable<Json>,"name"?: string,"payload_key_path"?: string | null,"preset"?: string | null,"public_id"?: string | null,"updated_at"?: string,"url"?: string | null,"url_domain"?: never,"vault_secret_name"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "webhook_endpoints_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                },"workflow_folders": {
                  Row: {
                    "client_id": number,"created_at": string,"created_by": string | null,"id": number,"name": string,"parent_id": number | null,"position": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"name": string,"parent_id"?: number | null,"position"?: number,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"created_by"?: string | null,"id"?: never,"name"?: string,"parent_id"?: number | null,"position"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workflow_folders_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflow_folders_client_id_parent_id_fkey"
      columns: ["client_id","parent_id"]
isOneToOne: false
      referencedRelation: "workflow_folders"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"workflow_versions": {
                  Row: {
                    "client_id": number,"created_at": string,"definition": NonNullable<Json>,"id": number,"needs": (string)[],"published_at": string,"published_by": string | null,"updated_at": string,"version": number,"workflow_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": number,"created_at"?: string,"definition": NonNullable<Json>,"id"?: never,"needs"?: (string)[],"published_at"?: string,"published_by"?: string | null,"updated_at"?: string,"version": number,"workflow_id": number
                  }
                  Update: {
                    "client_id"?: number,"created_at"?: string,"definition"?: NonNullable<Json>,"id"?: never,"needs"?: (string)[],"published_at"?: string,"published_by"?: string | null,"updated_at"?: string,"version"?: number,"workflow_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "workflow_versions_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflow_versions_client_id_workflow_id_fkey"
      columns: ["client_id","workflow_id"]
isOneToOne: false
      referencedRelation: "workflows"
      referencedColumns: ["client_id","id"]
    }
                  ]
                },"workflows": {
                  Row: {
                    "alerted_on": string | null,"client_id": number,"created_at": string,"created_by": string | null,"current_version_id": number | null,"deleted_at": string | null,"draft": NonNullable<Json>,"enabled": boolean,"enabled_at": string | null,"folder_id": number | null,"id": number,"key": string | null,"name": string,"next_fire_at": string | null,"trigger_kinds": (string)[],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alerted_on"?: string | null,"client_id": number,"created_at"?: string,"created_by"?: string | null,"current_version_id"?: number | null,"deleted_at"?: string | null,"draft": NonNullable<Json>,"enabled"?: boolean,"enabled_at"?: string | null,"folder_id"?: number | null,"id"?: never,"key"?: string | null,"name": string,"next_fire_at"?: string | null,"trigger_kinds"?: (string)[],"updated_at"?: string
                  }
                  Update: {
                    "alerted_on"?: string | null,"client_id"?: number,"created_at"?: string,"created_by"?: string | null,"current_version_id"?: number | null,"deleted_at"?: string | null,"draft"?: NonNullable<Json>,"enabled"?: boolean,"enabled_at"?: string | null,"folder_id"?: number | null,"id"?: never,"key"?: string | null,"name"?: string,"next_fire_at"?: string | null,"trigger_kinds"?: (string)[],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workflows_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflows_folder_fkey"
      columns: ["client_id","folder_id"]
isOneToOne: false
      referencedRelation: "workflow_folders"
      referencedColumns: ["client_id","id"]
    }
                  ]
                }
          }
          Views: {
            "grant_budget_totals": {
                  Row: {
                    "amount_cents": number | null,"budget_id": number | null,"category": string | null,"funding_source": string | null,"period": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                }
          }
          Functions: {
            "a2p_status_set":
{ Args: { "p_client_id": number,"p_label": string,"p_status": string }; Returns: boolean
                           },
"add_agency_member":
{ Args: { "p_actor": string,"p_agency_id": number,"p_client_ids": (number)[],"p_role": string,"p_user_id": string }; Returns: number
                           },
"advance_balance_confirm":
{ Args: { "p_advance_id": number,"p_balance_cents": number,"p_on": string }; Returns: number
                           },
"agency_hq_summary":
{ Args: Record<PropertyKey, never>; Returns: {
              "billing_status": string,"client_id": number,"client_since": string,"collected_month_cents": number,"connections": Json,"email_provider": string,"has_contact": boolean,"last_lead_on": string,"last_sync_status": string,"leads_7d": number,"leads_week": number,"location_address": string,"location_phone": string,"monthly_fee_cents": number,"name": string,"oldest_overdue_on": string,"open_value_cents": number,"overdue_tasks": number,"pack_key": string,"pack_version": number,"sms_provider": string,"started_on": string,"term_ends_on": string,"timezone": string,"today": string,"went_live_on": string,"won_month_cents": number,"workflow_on": boolean,"workflow_problems": number
            }[]
                           },
"agency_set_alert_client":
{ Args: { "p_client_id": number }; Returns: undefined
                           },
"agent_files_new":
{ Args: { "p_client_id": number }; Returns: {
              "deal_name": string,"missing": (string)[],"opportunity_id": number,"partner_name": string,"sent_at": string
            }[]
                           },
"ai_job_set":
{ Args: { "p_client_id": number,"p_job": string,"p_on": boolean }; Returns: boolean
                           },
"ai_replies_set":
{ Args: { "p_auto_pilot": boolean,"p_auto_suggest": boolean,"p_client_id": number }; Returns: undefined
                           },
"ai_replies_unlock":
{ Args: { "p_client_id": number }; Returns: number
                           },
"ai_reply_claim":
{ Args: { "p_limit": number }; Returns: Json
                           },
"ai_reply_done":
{ Args: { "p_client_id": number,"p_conversation_id": number,"p_lock": string,"p_wait_until": string }; Returns: boolean
                           },
"ai_reply_handover":
{ Args: { "p_client_id": number,"p_conversation_id": number,"p_key": string,"p_reason": string,"p_title": string }; Returns: undefined
                           },
"ai_reply_queue_add":
{ Args: { "p_client_id": number,"p_contact_id": number,"p_settle_seconds": number }; Returns: boolean
                           },
"ai_reply_take":
{ Args: { "p_client_id": number,"p_conversation_id": number,"p_key": number,"p_lock": string }; Returns: string
                           },
"ai_rule_add":
{ Args: { "p_body": string,"p_client_id": number,"p_from_edit"?: boolean }; Returns: Json
                           },
"ai_rule_change":
{ Args: { "p_action": string,"p_body"?: string,"p_client_id": number,"p_id": number }; Returns: undefined
                           },
"ai_run_begin":
{ Args: { "p_client_id": number,"p_door": string,"p_job": string,"p_model": string }; Returns: number
                           },
"ai_run_finish":
{ Args: { "p_client_id": number,"p_cost": number,"p_error": string,"p_id": number,"p_input": number,"p_model": string,"p_output": number,"p_status": string }; Returns: boolean
                           },
"ai_status":
{ Args: { "p_client_id": number }; Returns: Json
                           },
"ai_step_facts":
{ Args: { "p_client_id": number }; Returns: Json
                           },
"ai_suggestion_store":
{ Args: { "p_body": string,"p_client_id": number,"p_conversation_id": number,"p_held"?: string,"p_nonce": string }; Returns: undefined
                           },
"ai_switch_set":
{ Args: { "p_client_id": number,"p_on": boolean }; Returns: boolean
                           },
"ai_usage_add":
{ Args: { "p_client_id": number,"p_cost": number,"p_model": string }; Returns: number
                           },
"anet_pay_key":
{ Args: { "p_client_id": number,"p_ref": string }; Returns: string
                           },
"anet_pay_open":
{ Args: { "p_client_id": number,"p_ref": string }; Returns: Json
                           },
"anet_pay_rekey":
{ Args: { "p_client_id": number,"p_invoice_id": number,"p_key": string,"p_url": string }; Returns: undefined
                           },
"app_error_record":
{ Args: { "p_code": string,"p_digest": string,"p_kind": string,"p_name": string,"p_route": string,"p_source": string,"p_stack": string }; Returns: undefined
                           },
"app_shell":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"application_ask":
{ Args: { "p_opportunity_id": number }; Returns: number
                           },
"apply_pack":
{ Args: { "p_client_id": number,"p_pack_key": string,"p_pack_version": number }; Returns: Json
                           },
"apply_pack_services":
{ Args: { "p_client_id": number,"p_pack_key": string,"p_pack_version": number }; Returns: undefined
                           },
"appointment_book":
{ Args: { "p_anyway"?: boolean,"p_booked_via"?: string,"p_calendar": number,"p_contact"?: number,"p_deal"?: number,"p_member"?: string,"p_new"?: Json,"p_notes"?: string,"p_service"?: number,"p_starts_at": string,"p_timezone"?: string }; Returns: number
                           },
"appointment_cancel":
{ Args: { "p_id": number,"p_reason"?: string }; Returns: undefined
                           },
"appointment_move":
{ Args: { "p_id": number,"p_starts_at": string }; Returns: undefined
                           },
"appointment_notes_set":
{ Args: { "p_id": number,"p_notes": string }; Returns: undefined
                           },
"appointment_reassign":
{ Args: { "p_anyway"?: boolean,"p_id": number,"p_member": string,"p_reason"?: string }; Returns: undefined
                           },
"appointment_record":
{ Args: { "p_client_id": number,"p_contact": number,"p_deal"?: number,"p_minutes": number,"p_notes"?: string,"p_starts_at": string,"p_title": string }; Returns: number
                           },
"appointment_series_book":
{ Args: { "p_anyway": boolean,"p_calendar": number,"p_contact": number,"p_deal": number,"p_dry_run"?: boolean,"p_member": string,"p_new": Json,"p_notes": string,"p_rule": Json,"p_service": number,"p_starts_at": string,"p_taken": string,"p_timezone": string }; Returns: Json
                           },
"appointment_series_change":
{ Args: { "p_action": string,"p_dry_run"?: boolean,"p_id": number,"p_reason"?: string,"p_scope": string,"p_starts_at"?: string,"p_taken"?: string }; Returns: Json
                           },
"appointment_series_held":
{ Args: { "p_ids": (number)[] }; Returns: number[]
                           },
"appointment_series_start":
{ Args: { "p_dry_run"?: boolean,"p_id": number,"p_rule": Json,"p_taken": string }; Returns: Json
                           },
"appointment_status_remove":
{ Args: { "p_id": number }; Returns: string
                           },
"appointment_status_rename":
{ Args: { "p_client_id": number,"p_name": string,"p_status": string }; Returns: undefined
                           },
"appointment_status_restore":
{ Args: { "p_id": number }; Returns: undefined
                           },
"appointment_status_save":
{ Args: { "p_client_id": number,"p_color": string,"p_id": number,"p_name": string,"p_sort": number,"p_under": string }; Returns: number
                           },
"appointment_status_set":
{ Args: { "p_custom"?: number,"p_id": number,"p_status": string }; Returns: undefined
                           },
"approvals_waiting":
{ Args: { "p_client_id"?: number }; Returns: {
              "client_id": number,"contact_id": number,"drafts": Json,"enrollment_id": number,"escalated": Json,"node_id": string,"reviews": Json,"since": string,"subject_id": number,"subject_type": string,"timeout_at": string,"workflow_id": number
            }[]
                           },
"authorization_revoke":
{ Args: { "p_authorization_id": number,"p_note": string }; Returns: number
                           },
"authorization_scope_keys":
{ Args: { "p_kind": string }; Returns: (string)[]
                           },
"authorization_scope_required":
{ Args: { "p_kind": string }; Returns: (string)[]
                           },
"billing_contact_pays":
{ Args: { "p_client_id": number,"p_contact_id": number,"p_customer_id": string }; Returns: boolean
                           },
"billing_from_stripe":
{ Args: { "p_ai_addon": string,"p_attempt": number,"p_customer_id": string,"p_failed_invoice_id": string,"p_status": string,"p_subscription_id": string }; Returns: undefined
                           },
"billing_payment_received":
{ Args: { "p_customer_id": string,"p_invoice_id": string }; Returns: undefined
                           },
"booking_change_cancel":
{ Args: { "p_hash": string }; Returns: string
                           },
"booking_change_issue":
{ Args: { "p_appointment_id": number,"p_client_id": number,"p_hash": string }; Returns: undefined
                           },
"booking_change_move":
{ Args: { "p_hash": string,"p_starts_at": string }; Returns: string
                           },
"booking_change_slots":
{ Args: { "p_from": string,"p_hash": string,"p_to": string,"p_tz": string }; Returns: {
              "day": string,"member": string,"reason": string,"starts_at": string
            }[]
                           },
"booking_change_states":
{ Args: { "p_appointment_id": number,"p_client_id": number }; Returns: Json
                           },
"booking_change_take":
{ Args: { "p_hash": string,"p_ip": string,"p_what": string }; Returns: string
                           },
"booking_change_view":
{ Args: { "p_hash": string }; Returns: Json
                           },
"booking_confirm_sent":
{ Args: { "p_appointment_id": number,"p_channel": string,"p_client_id": number,"p_code": string }; Returns: undefined
                           },
"booking_confirm_use":
{ Args: { "p_hash": string }; Returns: boolean
                           },
"booking_confirm_view":
{ Args: { "p_hash": string }; Returns: Json
                           },
"booking_deposit_ask":
{ Args: { "p_appointment_id": number }; Returns: undefined
                           },
"booking_group_view":
{ Args: { "p_client": string,"p_group": string }; Returns: Json
                           },
"booking_holds_release":
{ Args: { "p_limit": number }; Returns: {
              "appointment_id": number,"client_id": number,"provider_invoice_id": string
            }[]
                           },
"booking_link_off":
{ Args: { "p_appointment_id": number,"p_client_id": number,"p_provider_invoice_id": string }; Returns: undefined
                           },
"booking_once_make":
{ Args: { "p_calendar": number,"p_client_id": number,"p_contact": number,"p_hash": string }; Returns: string
                           },
"booking_once_view":
{ Args: { "p_hash": string }; Returns: Json
                           },
"booking_page_book":
{ Args: { "p_booker": Json,"p_calendar": number,"p_confirm_hash": string,"p_evidence": Json,"p_once_hash"?: string,"p_repeat"?: Json,"p_starts_at": string,"p_timezone": string }; Returns: Json
                           },
"booking_page_lead":
{ Args: { "p_calendar": number,"p_ip": string,"p_lead": Json }; Returns: undefined
                           },
"booking_page_take":
{ Args: { "p_calendar": number,"p_ip": string }; Returns: string
                           },
"booking_page_view":
{ Args: { "p_calendar": string,"p_client": string }; Returns: Json
                           },
"booking_pay_find":
{ Args: { "p_hash": string }; Returns: Json
                           },
"booking_pay_issue":
{ Args: { "p_appointment_id": number,"p_client_id": number,"p_hash": string }; Returns: undefined
                           },
"booking_pay_keep":
{ Args: { "p_appointment_id": number,"p_client_id": number,"p_provider": string,"p_provider_invoice_id": string,"p_url": string }; Returns: string
                           },
"booking_pay_legacy":
{ Args: { "p_appointment_id": number,"p_client_id": number }; Returns: boolean
                           },
"booking_pay_ready":
{ Args: { "p_client_id": number }; Returns: boolean
                           },
"booking_pay_view":
{ Args: { "p_appointment_id": number,"p_client_id": number }; Returns: Json
                           },
"booking_refund_done":
{ Args: { "p_client_id": number,"p_code": string,"p_payment_id": number }; Returns: boolean
                           },
"booking_refunds_claim":
{ Args: { "p_limit": number }; Returns: {
              "appointment_id": number,"cents": number,"client_id": number,"payment_id": number,"provider": string,"provider_payment_id": string,"reason": string,"tries": number
            }[]
                           },
"business_audit_check_save":
{ Args: { "p_check_id": number,"p_client_id": number,"p_cost_microcents": number,"p_evidence": Json,"p_findings": Json,"p_lock": string,"p_reason_code": string,"p_result": Json,"p_status": string,"p_unsure"?: Json }; Returns: undefined
                           },
"business_audit_claim":
{ Args: { "p_audits": number,"p_keys": (string)[] }; Returns: {
              "audit_id": number,"check_key": string,"client_id": number,"id": number,"locked_until": string,"pack_key": string,"url": string
            }[]
                           },
"business_audit_delete":
{ Args: { "p_audit_id": number,"p_client_id": number }; Returns: undefined
                           },
"business_audit_finding_confirm":
{ Args: { "p_audit_id": number,"p_client_id": number,"p_finding_id": number,"p_found": boolean,"p_note": string,"p_sentence": string,"p_storage_path": string,"p_twins": Json,"p_user_id": string }; Returns: undefined
                           },
"business_audit_finding_dismiss":
{ Args: { "p_client_id": number,"p_dismiss": boolean,"p_finding_id": number,"p_reason": string }; Returns: undefined
                           },
"business_audit_findings_for_company":
{ Args: { "p_client_id": number,"p_company_id": number }; Returns: {
              "audit_id": number,"check_key": string,"evidence_ids": (number)[],"id": number,"key": string,"kind": string,"measured_at": string,"sentence": string,"severity": number,"stale": boolean,"v": number
            }[]
                           },
"business_audit_findings_replace":
{ Args: { "p_audit_id": number,"p_check_key": string,"p_client_id": number,"p_findings": Json }; Returns: undefined
                           },
"business_audit_findings_v2_for_worker":
{ Args: { "p_client_id": number,"p_company_id": number }; Returns: {
              "audit_id": number,"check_key": string,"evidence_ids": (number)[],"id": number,"key": string,"kind": string,"measured_at": string,"mode": string,"origin": string,"sentence": string,"severity": number,"stale": boolean,"status": string,"v": number
            }[]
                           },
"business_audit_interview_clear":
{ Args: { "p_audit_id": number,"p_client_id": number }; Returns: undefined
                           },
"business_audit_interview_save":
{ Args: { "p_answers": Json,"p_audit_id": number,"p_business_type": string,"p_client_id": number,"p_done": boolean,"p_how": string,"p_not_health": boolean,"p_owner_agreed": boolean }; Returns: number
                           },
"business_audit_light_claim":
{ Args: { "p_audit_id": number,"p_client_id": number,"p_keys": (string)[],"p_until": string }; Returns: {
              "audit_id": number,"check_key": string,"client_id": number,"id": number,"locked_until": string,"pack_key": string,"url": string
            }[]
                           },
"business_audit_light_start":
{ Args: { "p_client_id": number,"p_company_id": number,"p_hold_until"?: string,"p_pack_key": string,"p_url": string }; Returns: number
                           },
"business_audit_observe":
{ Args: { "p_audit_id": number,"p_check_key": string,"p_client_id": number,"p_field": string,"p_note": string,"p_seen_at": string,"p_storage_path": string,"p_value": Json }; Returns: number
                           },
"business_audit_optout_set":
{ Args: { "p_agency_id": number,"p_domain": string,"p_on": boolean,"p_reason": string }; Returns: undefined
                           },
"business_audit_removals_done":
{ Args: { "p_client_id": number,"p_paths": (string)[] }; Returns: number
                           },
"business_audit_removals_due":
{ Args: { "p_limit": number }; Returns: {
              "client_id": number,"storage_path": string
            }[]
                           },
"business_audit_reply_start":
{ Args: { "p_client_id": number,"p_company_id": number,"p_opportunity_id": number,"p_owner_user_id": string }; Returns: number
                           },
"business_audit_review":
{ Args: { "p_audit_id": number,"p_client_id": number,"p_interview_updated_at": string,"p_report": Json,"p_user_id": string }; Returns: undefined
                           },
"business_audit_start":
{ Args: { "p_city": string,"p_client_id": number,"p_company_id": number,"p_company_name": string,"p_not_on_google": boolean,"p_opportunity_id": number,"p_pack_key": string,"p_place_id": string,"p_url": string }; Returns: number
                           },
"business_audit_test_follow_up":
{ Args: { "p_audit_id": number,"p_checked_until": string,"p_client_id": number,"p_reply_at": string,"p_test_id": number }; Returns: undefined
                           },
"business_audit_test_log":
{ Args: { "p_answer_seconds": number,"p_audit_id": number,"p_channel": string,"p_client_id": number,"p_note": string,"p_outcome": string,"p_outside_hours": boolean,"p_placed_at": string,"p_reply_at": string,"p_storage_path": string,"p_to_number": string }; Returns: number
                           },
"business_audit_usage_add":
{ Args: { "p_client_id": number,"p_sku": string }; Returns: undefined
                           },
"business_hours_set":
{ Args: { "p_client_id": number,"p_hours": Json }; Returns: undefined
                           },
"calendar_archive":
{ Args: { "p_archived": boolean,"p_id": number }; Returns: undefined
                           },
"calendar_delete":
{ Args: { "p_id": number }; Returns: undefined
                           },
"calendar_group_delete":
{ Args: { "p_id": number }; Returns: undefined
                           },
"calendar_group_save":
{ Args: { "p_calendars": (number)[],"p_client_id": number,"p_group": Json,"p_id": number }; Returns: number
                           },
"calendar_members_set":
{ Args: { "p_calendar": number,"p_members": Json }; Returns: undefined
                           },
"calendar_next_up":
{ Args: { "p_calendar": number }; Returns: (string)[]
                           },
"calendar_people_google":
{ Args: { "p_client_id": number }; Returns: {
              "state": string,"user_id": string
            }[]
                           },
"calendar_save":
{ Args: { "p_calendar": Json,"p_client_id": number,"p_id": number }; Returns: number
                           },
"calendar_slots":
{ Args: { "p_calendar": number,"p_from": string,"p_member"?: string,"p_service"?: number,"p_to": string,"p_tz": string }; Returns: {
              "day": string,"member": string,"reason": string,"starts_at": string
            }[]
                           },
"calendar_slots_service":
{ Args: { "p_calendar": number,"p_from": string,"p_member"?: string,"p_service"?: number,"p_to": string,"p_tz": string }; Returns: {
              "day": string,"member": string,"reason": string,"starts_at": string
            }[]
                           },
"call_browser_members":
{ Args: { "p_client_id": number }; Returns: string[]
                           },
"call_connect":
{ Args: { "p_call_id": number,"p_call_sid": string,"p_client_id": number }; Returns: Json
                           },
"call_number_member":
{ Args: { "p_client_id": number,"p_phone_number_id": number }; Returns: Json
                           },
"call_outcome_set":
{ Args: { "p_call_id": number,"p_outcome": string }; Returns: Json
                           },
"call_record":
{ Args: { "p_call": Json,"p_client_id": number }; Returns: number
                           },
"call_start":
{ Args: { "p_anyway"?: boolean,"p_client_id": number,"p_contact_id": number,"p_key_sha256": string,"p_phone_number_id": number,"p_purpose"?: string,"p_way"?: string }; Returns: Json
                           },
"call_voice_claim":
{ Args: { "p_client_id": number,"p_gone"?: string,"p_lease": string }; Returns: string
                           },
"call_voice_store":
{ Args: { "p_client_id": number,"p_lease": string,"p_secret"?: string }; Returns: boolean
                           },
"calls_abroad_set":
{ Args: { "p_client_id": number,"p_on": boolean }; Returns: undefined
                           },
"claim_sync_job":
{ Args: Record<PropertyKey, never>; Returns: {
              "client_id": number,
"counts": NonNullable<Json>,
"created_at": string,
"created_by": string | null,
"cursor": Json | null,
"direction": string,
"error": string | null,
"failures": number,
"finished_at": string | null,
"id": number,
"last_batch_at": string | null,
"locked_until": string | null,
"mode": string,
"started_at": string | null,
"status": string,
"updated_at": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "sync_jobs"
        isOneToOne: false
        isSetofReturn: true
      } },
"client_booking_path":
{ Args: { "p_client_id": number }; Returns: string
                           },
"client_closed_until":
{ Args: { "p_at": string,"p_client_id": number }; Returns: string
                           },
"client_code_shown":
{ Args: { "p_client_id": number }; Returns: boolean
                           },
"client_daily_digest":
{ Args: { "p_client_id": number,"p_day": string }; Returns: {
              "collected_cents": number,"deals_won": number,"new_leads": number,"replies_waiting": number,"tasks_due": number,"tasks_overdue": number,"won_cents": number
            }[]
                           },
"client_delete":
{ Args: { "p_client_id": number,"p_name": string }; Returns: undefined
                           },
"client_entitlements":
{ Args: { "p_client_ids": (number)[] }; Returns: {
              "all_modules": boolean,"client_id": number,"modules": (string)[],"usage": Json
            }[]
                           },
"client_fee_default_set":
{ Args: { "p_client_id": number,"p_fee_bp": number }; Returns: undefined
                           },
"client_internal_set":
{ Args: { "p_client_id": number,"p_internal": boolean }; Returns: undefined
                           },
"client_is_demo":
{ Args: { "p_client_id": number }; Returns: boolean
                           },
"client_message_approve":
{ Args: { "p_item_keys": (string)[],"p_opportunity_id": number,"p_reminders": boolean,"p_template": string,"p_values": Json }; Returns: number
                           },
"client_message_cancel":
{ Args: { "p_id": number }; Returns: number
                           },
"client_message_done":
{ Args: { "p_client_id": number,"p_id": number,"p_lock": string,"p_message_id": number,"p_reason": string,"p_status": string,"p_until"?: string }; Returns: boolean
                           },
"client_message_items":
{ Args: { "p_client_id": number,"p_id": number }; Returns: Json
                           },
"client_message_queue":
{ Args: { "p_assignee": string,"p_client_id": number,"p_contact_id": number,"p_content_class": string,"p_due_at": string,"p_fallback_title": string,"p_opportunity_id": number,"p_template": string,"p_values": Json }; Returns: number
                           },
"client_module_on":
{ Args: { "p_client_id": number,"p_module": string }; Returns: boolean
                           },
"client_pack_mark":
{ Args: { "p_client_id": number,"p_pack_key": string,"p_pack_version": number }; Returns: undefined
                           },
"client_plan_set":
{ Args: { "p_addons": (string)[],"p_ai_tier": string,"p_client_id": number,"p_plan_key": string,"p_use_plan_fee": boolean }; Returns: boolean
                           },
"client_powers":
{ Args: { "p_client_id": number }; Returns: {
              "admin": boolean,"money": boolean,"vault": boolean
            }[]
                           },
"client_restore":
{ Args: { "p_client_id": number }; Returns: undefined
                           },
"client_tags_in_use":
{ Args: { "p_client_id": number }; Returns: (string)[]
                           },
"commission_clawback":
{ Args: { "p_cents": number,"p_commission_id": number,"p_on": string,"p_reason": string }; Returns: undefined
                           },
"commission_line_adjust":
{ Args: { "p_amount_cents": number,"p_client_id": number,"p_partner_id": number,"p_reason": string }; Returns: number
                           },
"commission_line_approve":
{ Args: { "p_client_id": number,"p_line_id": number }; Returns: undefined
                           },
"commission_line_catch_up":
{ Args: { "p_client_id": number,"p_reason": string,"p_referral_id": number }; Returns: number
                           },
"commission_line_void":
{ Args: { "p_client_id": number,"p_line_id": number,"p_reason": string }; Returns: undefined
                           },
"commission_record":
{ Args: { "p_commission_id": number,"p_received_cents": number,"p_received_on": string }; Returns: undefined
                           },
"commission_returned":
{ Args: { "p_cents": number,"p_commission_id": number,"p_on": string }; Returns: undefined
                           },
"commission_rule_clear":
{ Args: { "p_client_id": number,"p_partner_id": number }; Returns: undefined
                           },
"commission_rule_save":
{ Args: { "p_client_id": number,"p_flat_cents": number,"p_kind": string,"p_partner_id": number,"p_rate_bp": number }; Returns: undefined
                           },
"connect_invite_connected":
{ Args: { "p_account_ref": string,"p_client_id": number,"p_invite_id": number }; Returns: undefined
                           },
"connect_invite_create":
{ Args: { "p_client_id": number,"p_provider": string,"p_scopes": (string)[] }; Returns: number
                           },
"connect_invite_finish":
{ Args: { "p_provider": string,"p_state": string }; Returns: {
              "client_id": number,"id": number,"provider": string,"scopes": (string)[]
            }[]
                           },
"connect_invite_issue_token":
{ Args: { "p_client_id": number,"p_invite_id": number,"p_token_sha256": string }; Returns: undefined
                           },
"connect_invite_reopen":
{ Args: { "p_client_id": number,"p_invite_id": number }; Returns: boolean
                           },
"connect_invite_resolve":
{ Args: { "p_token_sha256": string }; Returns: {
              "business": string,"client_id": number,"id": number,"provider": string,"scopes": (string)[]
            }[]
                           },
"connect_invite_revoke":
{ Args: { "p_id": number }; Returns: undefined
                           },
"connect_invite_state":
{ Args: { "p_invite_id": number }; Returns: string
                           },
"connection_disconnect":
{ Args: { "p_client_id": number,"p_provider": string }; Returns: boolean
                           },
"connection_secret_drop":
{ Args: { "p_client_id": number,"p_name": string }; Returns: boolean
                           },
"connection_secret_read":
{ Args: { "p_client_id": number,"p_name": string }; Returns: string
                           },
"connection_secret_store":
{ Args: { "p_client_id": number,"p_name": string,"p_secret": string }; Returns: string
                           },
"contact_dnd_auto":
{ Args: { "p_channels": (string)[],"p_client_id": number,"p_contact_id": number,"p_on": boolean,"p_source": string }; Returns: Json
                           },
"contact_dnd_set":
{ Args: { "p_channels": (string)[],"p_confirmed"?: boolean,"p_contact_id": number,"p_on": boolean }; Returns: undefined
                           },
"contact_mark_replied":
{ Args: { "p_contact_id": number }; Returns: undefined
                           },
"contact_texts_stopped":
{ Args: { "p_contact_id": number }; Returns: {
              "source": string,"stopped_at": string
            }[]
                           },
"contacts_in_segment":
{ Args: { "p_client_id": number,"p_contact_id"?: number,"p_filter": Json }; Returns: {
              "address_city": string | null,
"address_state": string | null,
"address_street": string | null,
"address_zip": string | null,
"client_id": number,
"company_id": number | null,
"created_at": string,
"custom": NonNullable<Json>,
"date_of_birth": string | null,
"email": string | null,
"email_key": string | null,
"first_name": string | null,
"id": number,
"imported_at": string | null,
"last_name": string | null,
"location_id": number | null,
"owner_user_id": string | null,
"phone": string | null,
"phone_changed_at": string | null,
"source": string | null,
"tags": (string)[],
"timezone": string | null,
"updated_at": string,
"website": string | null
            }[]
                          SetofOptions: {
        from: "*"
        to: "contacts"
        isOneToOne: false
        isSetofReturn: true
      } },
"conversation_ai_pause":
{ Args: { "p_id": number,"p_on": boolean }; Returns: undefined
                           },
"conversation_archive":
{ Args: { "p_id": number,"p_on": boolean }; Returns: undefined
                           },
"conversation_counts":
{ Args: { "p_client": number }; Returns: Json
                           },
"conversation_export_audit":
{ Args: { "p_id": number,"p_rows": number }; Returns: undefined
                           },
"conversation_list":
{ Args: { "p_awaiting"?: boolean,"p_before"?: string,"p_before_id"?: number,"p_channel"?: string,"p_client": number,"p_limit"?: number,"p_q"?: string,"p_starred"?: boolean,"p_tab"?: string,"p_tag"?: string,"p_unread"?: boolean }; Returns: {
              "archived_at": string,"contact_id": number,"email": string,"first_name": string,"id": number,"inbound_seq": number,"last_at": string,"last_channel": string,"last_direction": string,"last_inbound_at": string,"last_name": string,"match": string,"owner_user_id": string,"phone": string,"preview": string,"starred": boolean,"tags": (string)[],"unread": number,"updated_at": string
            }[]
                           },
"conversation_note_add":
{ Args: { "p_body": string,"p_conversation_id": number,"p_mentions"?: (string)[] }; Returns: number
                           },
"conversation_note_delete":
{ Args: { "p_id": number }; Returns: undefined
                           },
"conversation_note_edit":
{ Args: { "p_body": string,"p_id": number,"p_mentions"?: (string)[] }; Returns: undefined
                           },
"conversation_previews":
{ Args: { "p_client_id": number,"p_ids": (number)[] }; Returns: {
              "id": number,"preview": string
            }[]
                           },
"conversation_read":
{ Args: { "p_id": number,"p_seen_seq": number }; Returns: number
                           },
"conversation_search_hits":
{ Args: { "p_client": number,"p_q": string,"p_snippets"?: (number)[] }; Returns: {
              "body": string,"contact_id": number
            }[]
                           },
"conversation_unread":
{ Args: { "p_id": number }; Returns: undefined
                           },
"conversations_bulk":
{ Args: { "p_action": string,"p_client": number,"p_ids": (number)[],"p_owner"?: string,"p_seen"?: (number)[] }; Returns: number
                           },
"count_contacts":
{ Args: { "p_client_id": number,"p_leads_from"?: string,"p_leads_to"?: string,"p_no_owner"?: boolean,"p_no_source"?: boolean,"p_owner"?: string,"p_source_key"?: string,"p_tag": string }; Returns: number
                           },
"coupon_redeem":
{ Args: { "p_contact_id": number,"p_coupon_id": number,"p_invoice_id": number }; Returns: boolean
                           },
"coupon_uses":
{ Args: { "p_client_id": number }; Returns: {
              "coupon_id": number,"used": number
            }[]
                           },
"create_client_with_pack":
{ Args: { "p_agency_id": number,"p_location": Json,"p_name": string,"p_pack_key": string,"p_pack_version": number,"p_timezone": string }; Returns: number
                           },
"deal_items_held":
{ Args: { "p_opportunity_id": number }; Returns: (string)[]
                           },
"deal_links_handed_out":
{ Args: { "p_opportunity_id": number }; Returns: (number)[]
                           },
"deal_mark_funded":
{ Args: { "p_fee_bp"?: number,"p_funded_cents": number,"p_funded_on": string,"p_lender_id": number,"p_net_disbursed_cents": number,"p_opportunity_id": number }; Returns: Json
                           },
"deal_renewal":
{ Args: { "p_opportunity_id": number }; Returns: Json
                           },
"deleted_clients":
{ Args: Record<PropertyKey, never>; Returns: {
              "deleted_at": string,"id": number,"kept_reason": string,"name": string,"pack": string,"purge_on": string
            }[]
                           },
"demo_chat_begin":
{ Args: { "p_client_id": number,"p_first_name": string }; Returns: Json
                           },
"demo_line_open":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"demo_prospect_live":
{ Args: { "p_client_id": number }; Returns: number
                           },
"demo_prospect_save":
{ Args: { "p_area": string,"p_business_name": string,"p_business_phone": string,"p_calendar_id": number,"p_client_id": number,"p_fee_cents": number,"p_fee_label": string,"p_on_call_phone": string,"p_timezone": string,"p_trade": string,"p_urgent_words": (string)[],"p_website": string }; Returns: number
                           },
"dnc_check":
{ Args: { "p_today"?: string }; Returns: Json
                           },
"dnc_import_add":
{ Args: { "p_client_id": number,"p_import_id": number,"p_numbers": (string)[] }; Returns: number
                           },
"dnc_import_check":
{ Args: { "p_client_id": number,"p_import_id": number }; Returns: Json
                           },
"dnc_import_finish":
{ Args: { "p_area_code": string,"p_client_id": number,"p_import_id": number }; Returns: Json
                           },
"dnc_import_start":
{ Args: { "p_client_id": number,"p_downloaded_on": string }; Returns: number
                           },
"dnc_list_status":
{ Args: { "p_client_id": number }; Returns: Json
                           },
"document_link_create":
{ Args: { "p_client_id": number,"p_contact_id": number,"p_due_at": string,"p_expires_at": string,"p_items": Json,"p_opportunity_id": number }; Returns: number
                           },
"document_link_handed_out":
{ Args: { "p_client_id": number,"p_link_id": number }; Returns: boolean
                           },
"document_link_issue_token":
{ Args: { "p_client_id": number,"p_expires_at": string,"p_link_id": number,"p_token_hash": string }; Returns: undefined
                           },
"document_link_resolve":
{ Args: { "p_token_hash": string }; Returns: {
              "business": string,"client_id": number,"contact_id": number,"link_id": number,"opportunity_id": number,"timezone": string
            }[]
                           },
"document_request_review":
{ Args: { "p_reason": string,"p_request_id": number,"p_status": string }; Returns: undefined
                           },
"engine_alert_sent":
{ Args: { "p_client_id": number,"p_workflow_id": number }; Returns: boolean
                           },
"engine_apply":
{ Args: { "p_client_id": number,"p_effect": Json,"p_enrollment_id": number,"p_lock": string,"p_next": Json,"p_node_id": string,"p_visit_no": number }; Returns: Json
                           },
"engine_appointments_sync":
{ Args: { "p_client_id": number,"p_events": Json,"p_quiet": boolean }; Returns: number
                           },
"engine_assigned_member":
{ Args: { "p_client_id": number,"p_contact_id": number,"p_opportunity_id": number }; Returns: string
                           },
"engine_begin":
{ Args: { "p_client_id": number,"p_enrollment_id": number,"p_lock": string,"p_node_id": string,"p_provider": string,"p_send": Json,"p_visit_no": number }; Returns: Json
                           },
"engine_busy_alert_sent":
{ Args: { "p_client_id": number }; Returns: boolean
                           },
"engine_busy_alerts_due":
{ Args: Record<PropertyKey, never>; Returns: {
              "alert_client_id": number,"client_id": number,"owners": (string)[]
            }[]
                           },
"engine_busy_people":
{ Args: { "p_calendar"?: number,"p_client_id": number }; Returns: {
              "days": number,"email": string,"own": boolean,"user_id": string
            }[]
                           },
"engine_busy_save":
{ Args: { "p_client_id": number,"p_from": string,"p_people": Json,"p_to": string }; Returns: number
                           },
"engine_busy_switch_off":
{ Args: { "p_client_id": number }; Returns: boolean
                           },
"engine_calendar_contacts":
{ Args: { "p_client_id": number,"p_emails": (string)[] }; Returns: {
              "contact_id": number,"email": string
            }[]
                           },
"engine_claim":
{ Args: { "p_limit": number }; Returns: {
              "attempt": number,
"caused_by_event_id": number | null,
"client_id": number,
"contact_id": number | null,
"created_at": string,
"ended_at": string | null,
"error_code": string | null,
"expired_leases": number,
"first_failed_at": string | null,
"from_call": boolean,
"goto_counts": NonNullable<Json>,
"id": number,
"job_id": number | null,
"locked_until": string | null,
"next_run_at": string | null,
"node_id": string | null,
"pause_pending": string | null,
"reentry_pending": boolean,
"reentry_trigger_id": string | null,
"reentry_vars": Json | null,
"started_at": string,
"started_by": string | null,
"status": string,
"subject_id": number,
"subject_type": string,
"test": boolean,
"trigger_id": string | null,
"updated_at": string,
"vars": NonNullable<Json>,
"version_id": number | null,
"visit_no": number,
"wait": NonNullable<Json>,
"workflow_id": number
            }[]
                          SetofOptions: {
        from: "*"
        to: "enrollments"
        isOneToOne: false
        isSetofReturn: true
      } },
"engine_claim_client_messages":
{ Args: { "p_limit": number }; Returns: {
              "approval": string,
"approved_at": string | null,
"approved_by": string | null,
"assignee_user_id": string | null,
"attempts": number,
"client_id": number,
"contact_id": number,
"content_class": string,
"created_at": string,
"due_at": string,
"fallback_title": string,
"id": number,
"item_keys": (string)[],
"link_id": number | null,
"locked_until": string | null,
"message_id": number | null,
"opportunity_id": number | null,
"reason_code": string | null,
"status": string,
"task_id": number | null,
"template": string,
"updated_at": string,
"values": NonNullable<Json>
            }[]
                          SetofOptions: {
        from: "*"
        to: "client_messages"
        isOneToOne: false
        isSetofReturn: true
      } },
"engine_claim_polls":
{ Args: { "p_limit": number }; Returns: {
              "account_ref": string | null,
"client_id": number,
"connected_by": string | null,
"created_at": string,
"hook_key": string | null,
"id": number,
"last_error_code": string | null,
"next_poll_at": string | null,
"poll_cursor": string | null,
"poll_locked_until": string | null,
"provider": string,
"replies_off_at": string | null,
"reply_domains": (string)[],
"scopes": (string)[],
"status": string,
"updated_at": string,
"vault_secret_name": string | null
            }[]
                          SetofOptions: {
        from: "*"
        to: "connections"
        isOneToOne: false
        isSetofReturn: true
      } },
"engine_client_owner":
{ Args: { "p_client_id": number }; Returns: string
                           },
"engine_closed_until":
{ Args: { "p_at": string,"p_client_id": number }; Returns: string
                           },
"engine_connection_restored":
{ Args: { "p_client_id": number,"p_provider": string }; Returns: number
                           },
"engine_contact_matches":
{ Args: { "p_client_id": number,"p_contact_id": number,"p_filter": Json }; Returns: boolean
                           },
"engine_due_alerts":
{ Args: Record<PropertyKey, never>; Returns: {
              "alert_client_id": number,"client_id": number,"problems": number,"workflow_id": number,"workflow_name": string
            }[]
                           },
"engine_event_add":
{ Args: { "p_client_id": number,"p_contact_id": number,"p_external_id": string,"p_kind": string,"p_payload": Json,"p_source": string,"p_subject_id": number,"p_subject_type": string }; Returns: number
                           },
"engine_finish":
{ Args: { "p_client_id": number,"p_enrollment_id": number,"p_error_code": string,"p_lock": string,"p_next": Json,"p_provider_ref": string,"p_status": string,"p_step_run_id": number }; Returns: boolean
                           },
"engine_fire_schedules":
{ Args: { "p_limit": number }; Returns: number[]
                           },
"engine_hold":
{ Args: { "p_attempt": number,"p_client_id": number,"p_detail": Json,"p_enrollment_id": number,"p_key_first_at"?: string,"p_lock": string,"p_quiet"?: boolean,"p_reason": string,"p_release"?: boolean,"p_until": string }; Returns: boolean
                           },
"engine_match_events":
{ Args: { "p_limit": number }; Returns: number[]
                           },
"engine_match_round":
{ Args: { "p_limit": number }; Returns: Json
                           },
"engine_next_fire":
{ Args: { "p_after": string,"p_client_id": number,"p_params": Json,"p_tz": string }; Returns: string
                           },
"engine_owners_and_admins":
{ Args: { "p_client_id": number }; Returns: string[]
                           },
"engine_person_google_alert_sent":
{ Args: { "p_client_id": number,"p_user": string }; Returns: boolean
                           },
"engine_person_google_alerts_due":
{ Args: Record<PropertyKey, never>; Returns: {
              "alert_client_id": number,"client_id": number,"user_id": string
            }[]
                           },
"engine_person_google_claim":
{ Args: { "p_limit": number }; Returns: {
              "client_id": number,"days": number,"locked_until": string,"user_id": string
            }[]
                           },
"engine_person_google_done":
{ Args: { "p_client_id": number,"p_code"?: string,"p_lock": string,"p_user": string }; Returns: boolean
                           },
"engine_pick_owner":
{ Args: { "p_client_id": number,"p_rotation_key": string,"p_users": (string)[],"p_weights": (number)[] }; Returns: string
                           },
"engine_poll_done":
{ Args: { "p_client_id": number,"p_connection_id": number,"p_cursor": string,"p_error_code": string,"p_lock": string,"p_next_poll_at": string }; Returns: boolean
                           },
"engine_stop":
{ Args: { "p_client_id": number,"p_detail": Json,"p_enrollment_id": number,"p_lock": string,"p_reason": string,"p_status": string }; Returns: boolean
                           },
"engine_window_open_at":
{ Args: { "p_at": string,"p_client_id": number,"p_window": Json,"p_zone": string }; Returns: string
                           },
"enrollment_approve":
{ Args: { "p_approve": boolean,"p_edits": Json,"p_enrollment_id": number,"p_node_id": string,"p_since": string }; Returns: undefined
                           },
"enrollment_escalate":
{ Args: { "p_enrollment_id": number,"p_node_id": string,"p_note"?: string,"p_since": string }; Returns: undefined
                           },
"enrollment_job_cancel":
{ Args: { "p_job_id": number }; Returns: number
                           },
"enrollment_job_create":
{ Args: { "p_batch_size": number,"p_every_minutes": number,"p_selection": Json,"p_selection_label": string,"p_start_at": string,"p_workflow_id": number }; Returns: number
                           },
"enrollment_job_preview":
{ Args: { "p_selection": Json,"p_workflow_id": number }; Returns: {
              "already_in": number,"filtered_out": number,"no_marketing_email": number,"no_marketing_sms": number,"reentry": string,"total": number
            }[]
                           },
"enrollment_job_status":
{ Args: { "p_job_id": number }; Returns: {
              "next_at": string,"pending": number,"skipped": number,"started": number
            }[]
                           },
"enrollment_remove":
{ Args: { "p_ids": (number)[] }; Returns: number
                           },
"enrollment_retry":
{ Args: { "p_ids": (number)[] }; Returns: number
                           },
"enrollment_send_back":
{ Args: { "p_enrollment_id": number,"p_node_id": string,"p_note": string,"p_since": string }; Returns: undefined
                           },
"enrollment_skip":
{ Args: { "p_ids": (number)[] }; Returns: number
                           },
"enrollment_start_manual":
{ Args: { "p_contact_id": number,"p_workflow_id": number }; Returns: number
                           },
"estimate_decide":
{ Args: { "p_choice": string,"p_reason": string,"p_token": string }; Returns: Json
                           },
"estimate_issue_link":
{ Args: { "p_client_id": number,"p_invoice_id": number,"p_key": string,"p_token_hash": string }; Returns: undefined
                           },
"estimate_view":
{ Args: { "p_token": string }; Returns: Json
                           },
"estimate_viewed":
{ Args: { "p_token": string }; Returns: undefined
                           },
"fee_agreement_ask":
{ Args: { "p_opportunity_id": number }; Returns: number
                           },
"fee_agreement_current":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"fee_agreement_publish":
{ Args: { "p_clauses": (string)[],"p_terms": Json }; Returns: string
                           },
"fee_invoice":
{ Args: { "p_due_on": string,"p_fee_id": number }; Returns: number
                           },
"fee_late_add":
{ Args: { "p_fee_id": number,"p_on"?: string }; Returns: number
                           },
"fee_payment_add":
{ Args: { "p_cents": number,"p_fee_id": number,"p_on": string,"p_without_late"?: boolean }; Returns: Json
                           },
"fee_payment_correct":
{ Args: { "p_cents": number,"p_fee_id": number,"p_on": string,"p_reason": string }; Returns: undefined
                           },
"fee_update":
{ Args: { "p_fee_id": number,"p_invoice_ref": string,"p_invoiced_on": string,"p_paid_cents": number,"p_paid_on": string,"p_rate_bp": number,"p_status": string }; Returns: undefined
                           },
"fee_void":
{ Args: { "p_fee_id": number,"p_reason": string }; Returns: undefined
                           },
"find_shared_contact":
{ Args: { "p_client_id": number,"p_email"?: string,"p_exclude": number,"p_phone"?: string }; Returns: number
                           },
"funding_application_send":
{ Args: { "p_answers_sha256"?: string,"p_client_id": number,"p_document_id": number,"p_expires_at": string,"p_opportunity_id": number,"p_page_count": number,"p_sha256": string }; Returns: Json
                           },
"funding_fees_owed":
{ Args: { "p_client_id": number }; Returns: {
              "amount_cents": number,"business": string,"due_on": string,"fee_id": number,"invoiced_on": string,"late_days": number,"late_fee_cents": number,"late_so_far_cents": number,"opportunity_id": number,"owed_cents": number,"paid_cents": number,"status": string
            }[]
                           },
"funding_files":
{ Args: { "p_client_id"?: number }; Returns: {
              "client_id": number,"closed_on": string,"created_on": string,"decided": boolean,"docs_complete_at": string,"docs_received": number,"docs_requested": number,"entered_stage_at": string,"follow_up_due_at": string,"funded_cents": number,"funded_on": string,"link_created_at": string,"name": string,"offer_chosen": boolean,"offer_expires_on": string,"opportunity_id": number,"overdue_stips": number,"pipeline_key": string,"stage_kind": string,"stage_name": string,"time_zone": string,"today": string
            }[]
                           },
"funding_hq_money":
{ Args: { "p_client_id": number,"p_from": string,"p_to": string }; Returns: Json
                           },
"funding_hq_route":
{ Args: { "p_client_id": number,"p_owner"?: string }; Returns: Json
                           },
"funding_intake_submit":
{ Args: { "p_answers": Json,"p_client": string,"p_form_sha256": string,"p_form_version": number,"p_ip": string,"p_user_agent": string }; Returns: string
                           },
"funding_intake_take":
{ Args: { "p_client": string,"p_ip": string }; Returns: string
                           },
"funding_intake_view":
{ Args: { "p_client": string }; Returns: Json
                           },
"funding_lender_stats":
{ Args: { "p_client_id": number,"p_from": string,"p_to": string }; Returns: {
              "approved": number,"decline_codes": Json,"funded": number,"funded_30d_cents": number,"has_active_agreement": boolean,"last_contact_on": string,"lender_id": number,"median_days_to_decision": number,"median_days_to_funding": number,"name": string,"next_review_on": string,"offers": number,"open_commissions": number,"status": string,"stips_per_deal": number,"submitted": number,"volume_minimum_cents": number,"withdrawn": number
            }[]
                           },
"funding_money_stats":
{ Args: { "p_client_id": number,"p_from": string,"p_to": string }; Returns: {
              "clawbacks": number,"commissions_expected_cents": number,"commissions_late": number,"commissions_received_cents": number,"fees_collected_cents": number,"fees_invoiced_cents": number,"fees_outstanding_cents": number
            }[]
                           },
"funding_product_options":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"funding_scorecard":
{ Args: { "p_client_id": number,"p_from": string,"p_to": string }; Returns: Json
                           },
"funding_watches_list":
{ Args: { "p_client_id": number,"p_opportunity_id"?: number }; Returns: {
              "business": string,"ends_on": string,"fee_id": number,"lenders": Json,"mid_done_on": string,"mid_on": string,"opportunity_id": number,"outcome": string,"outcome_lender": string,"outcome_on": string,"starts_on": string,"watch_id": number
            }[]
                           },
"ghl_a2p_confirm":
{ Args: { "p_approved": boolean,"p_client_id": number }; Returns: undefined
                           },
"ghl_connection_save":
{ Args: { "p_actor"?: string,"p_client_id": number,"p_location_id": string,"p_token": string }; Returns: undefined
                           },
"ghl_requests_add":
{ Args: { "p_client_id": number,"p_count": number }; Returns: number
                           },
"ghl_token_read":
{ Args: { "p_client_id": number }; Returns: string
                           },
"google_event_done":
{ Args: { "p_appointment_id": number,"p_client_id": number,"p_code"?: string,"p_event_id"?: string,"p_event_user"?: string,"p_gen": number,"p_lock": string,"p_meeting_url"?: string,"p_outcome": string,"p_retry_at"?: string }; Returns: boolean
                           },
"google_events_claim":
{ Args: { "p_appointment"?: number,"p_limit": number }; Returns: {
              "appointment_id": number,"client_id": number,"client_zone": string,"ends_at": string,"event_id": string,"event_user": string,"first_name": string,"gen": number,"holder_on": boolean,"invite": boolean,"location": string,"locked_until": string,"meeting_url": string,"own": boolean,"person": string,"person_email": string,"service": string,"starts_at": string,"status": string,"target_on": boolean,"time_zone": string,"tries": number,"video": boolean,"writer": string
            }[]
                           },
"grant_ai_drafting_scope":
{ Args: { "p_application_id": number }; Returns: {
              "rule": string,"rule_id": number,"scope": string
            }[]
                           },
"grant_ai_rule_approve":
{ Args: { "p_id": number }; Returns: undefined
                           },
"grant_ai_rule_record":
{ Args: { "p": Json }; Returns: number
                           },
"grant_ai_rule_supersede":
{ Args: { "p_id": number,"p_new": Json,"p_note": string }; Returns: number
                           },
"grant_ai_run_add":
{ Args: { "p_client_id": number,"p_cost_microcents": number,"p_error_code": string,"p_grant_document_id": number,"p_input_tokens": number,"p_model": string,"p_outcome": string,"p_output_tokens": number,"p_unsupported": number,"p_withheld": number }; Returns: number
                           },
"grant_application_lead_set":
{ Args: { "p_application_id": number,"p_user_id": string }; Returns: undefined
                           },
"grant_application_outside_move":
{ Args: { "p_application_id": number,"p_note": string,"p_to_stage": string }; Returns: undefined
                           },
"grant_application_stage_move":
{ Args: { "p_application_id": number,"p_note": string,"p_to_stage": string }; Returns: undefined
                           },
"grant_application_start":
{ Args: { "p_opportunity_id": number,"p_prep_days"?: number,"p_workspace_id": number }; Returns: number
                           },
"grant_application_withdraw":
{ Args: { "p_application_id": number,"p_note": string }; Returns: undefined
                           },
"grant_approval_request_link":
{ Args: { "p_request_id": number,"p_version_id": number }; Returns: number
                           },
"grant_assessment_save":
{ Args: { "p": Json,"p_application_id": number }; Returns: number
                           },
"grant_award_enrich":
{ Args: { "p": Json }; Returns: boolean
                           },
"grant_award_enrich_due":
{ Args: { "p_after": number,"p_limit": number,"p_listing": string }; Returns: {
              "award_number": string,"id": number,"source": string
            }[]
                           },
"grant_award_links_rebuild":
{ Args: { "p_opportunity_id": number }; Returns: number
                           },
"grant_award_listing_done":
{ Args: { "p": Json }; Returns: undefined
                           },
"grant_award_pattern_numbers":
{ Args: { "p_opportunity_id": number }; Returns: Json
                           },
"grant_award_search":
{ Args: { "p_filters"?: Json,"p_limit"?: number,"p_query": string }; Returns: {
              "amount_obligated_cents": number,"assistance_listings": (string)[],"award_date": string,"award_id": number,"award_number": string,"data_origin": string,"fiscal_year": number,"funder_id": number,"official_url": string,"recipient_classes": (string)[],"recipient_name": string,"recipient_state": string,"retrieved_at": string,"title": string
            }[]
                           },
"grant_award_upsert":
{ Args: { "p": Json }; Returns: {
              "created": boolean,"id": number
            }[]
                           },
"grant_brief_approve":
{ Args: { "p_brief_id": number,"p_note": string,"p_recommendation": string }; Returns: undefined
                           },
"grant_brief_claim_add":
{ Args: { "p": Json,"p_brief_id": number }; Returns: number
                           },
"grant_brief_claim_remove":
{ Args: { "p_claim_id": number,"p_note": string }; Returns: undefined
                           },
"grant_brief_draft_put":
{ Args: { "p_brief_id": number,"p_call": number,"p_claims": Json,"p_dropped": number }; Returns: undefined
                           },
"grant_brief_fail":
{ Args: { "p_brief_id": number,"p_code": string }; Returns: undefined
                           },
"grant_brief_request":
{ Args: { "p_application_id": number }; Returns: number
                           },
"grant_brief_reuse":
{ Args: { "p_brief_id": number,"p_inputs"?: Json,"p_inputs_hash": string }; Returns: number
                           },
"grant_brief_save":
{ Args: { "p": Json,"p_brief_id": number }; Returns: undefined
                           },
"grant_brief_submit":
{ Args: { "p_brief_id": number }; Returns: undefined
                           },
"grant_briefs_mark_stale":
{ Args: { "p_brief_ids": (number)[],"p_reason": string }; Returns: number
                           },
"grant_budget_confirm":
{ Args: { "p_budget_id": number,"p_unlinked_notes": Json }; Returns: undefined
                           },
"grant_budget_line_remove":
{ Args: { "p_line_id": number }; Returns: undefined
                           },
"grant_budget_line_save":
{ Args: { "p": Json,"p_budget_id": number }; Returns: number
                           },
"grant_budget_link_set":
{ Args: { "p_line_id": number,"p_links": Json }; Returns: undefined
                           },
"grant_budget_new":
{ Args: { "p_periods": number,"p_proposal_id": number }; Returns: number
                           },
"grant_budget_proposal_end":
{ Args: { "p_budget_id": number,"p_client_id": number,"p_error": string }; Returns: undefined
                           },
"grant_budget_proposal_request":
{ Args: { "p_budget_id": number }; Returns: undefined
                           },
"grant_budget_proposal_save":
{ Args: { "p_budget_id": number,"p_lines": Json,"p_run_id": number }; Returns: number
                           },
"grant_check_save":
{ Args: { "p": Json,"p_application_id": number }; Returns: number
                           },
"grant_client_approval_record":
{ Args: { "p": Json }; Returns: number
                           },
"grant_client_approval_revoke":
{ Args: { "p_approval_id": number,"p_note": string }; Returns: number
                           },
"grant_closeout_record":
{ Args: { "p": Json }; Returns: number
                           },
"grant_consent_record":
{ Args: { "p": Json }; Returns: number
                           },
"grant_consent_revoke":
{ Args: { "p_id": number }; Returns: undefined
                           },
"grant_coverage_default_states":
{ Args: { "p_agency_id": number }; Returns: (string)[]
                           },
"grant_coverage_sources":
{ Args: { "p_state": string }; Returns: {
              "coverage": string,"failing": number,"known": number,"manual": number
            }[]
                           },
"grant_detail_fetches_queue":
{ Args: { "p_data_origin": string,"p_since": string }; Returns: number
                           },
"grant_disclosure_record":
{ Args: { "p": Json }; Returns: number
                           },
"grant_disclosure_review":
{ Args: { "p_id": number,"p_note": string }; Returns: undefined
                           },
"grant_dispose_confirm":
{ Args: { "p_document_id": number,"p_note": string }; Returns: undefined
                           },
"grant_document_begin":
{ Args: { "p_kek_version": string,"p_kind": string,"p_mime": string,"p_size": number,"p_workspace_id": number,"p_wrapped_key": string }; Returns: {
              "file_name": string,"grant_document_id": number,"id": number,"storage_path": string
            }[]
                           },
"grant_document_link":
{ Args: { "p_kind": string,"p_vault_document_id": number,"p_workspace_id": number }; Returns: number
                           },
"grant_document_read_unscanned":
{ Args: { "p_grant_document_id": number }; Returns: undefined
                           },
"grant_document_retry":
{ Args: { "p_grant_document_id": number }; Returns: undefined
                           },
"grant_export_create":
{ Args: { "p_content_hash": string,"p_manifest": Json,"p_proposal_id": number }; Returns: number
                           },
"grant_export_downloaded":
{ Args: { "p_export_id": number }; Returns: undefined
                           },
"grant_export_store":
{ Args: { "p_export_id": number,"p_vault_document_id": number }; Returns: number
                           },
"grant_export_store_begin":
{ Args: { "p_content_hash": string,"p_export_id": number,"p_kek_version": string,"p_size": number,"p_wrapped_key": string }; Returns: {
              "id": number,"storage_path": string
            }[]
                           },
"grant_export_tamper_detected":
{ Args: { "p_actor": string,"p_client_id": number,"p_export_id": number }; Returns: undefined
                           },
"grant_extraction_open":
{ Args: { "p_client_id": number,"p_grant_document_id": number }; Returns: {
              "acked": boolean,"class": string,"kek_version": string,"mime": string,"policy": string,"storage_path": string,"vault_document_id": number,"workspace_id": number,"wrapped_key": string
            }[]
                           },
"grant_extraction_status":
{ Args: { "p_client_id": number,"p_code": string,"p_facts": number,"p_grant_document_id": number,"p_pages": number,"p_scan_status": string,"p_text_status": string }; Returns: string
                           },
"grant_fact_add":
{ Args: { "p_claim": string,"p_confirm": boolean,"p_field_key": string,"p_note": string,"p_source": string,"p_value": Json,"p_workspace_id": number }; Returns: number
                           },
"grant_fact_confirm":
{ Args: { "p_fact_id": number,"p_note": string }; Returns: undefined
                           },
"grant_fact_edit":
{ Args: { "p_claim": string,"p_confirm"?: boolean,"p_fact_id": number,"p_note": string,"p_value": Json }; Returns: number
                           },
"grant_fact_reject":
{ Args: { "p_fact_id": number,"p_note": string }; Returns: undefined
                           },
"grant_facts_expire":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"grant_facts_save_extracted":
{ Args: { "p_facts": Json,"p_run_id": number }; Returns: number
                           },
"grant_failed_jobs":
{ Args: { "p_client_id": number }; Returns: {
              "attempts": number,"client_job": boolean,"created_at": string,"finished_at": string,"id": number,"kind": string,"last_error_code": string
            }[]
                           },
"grant_finding_apply":
{ Args: { "p_finding_id": number,"p_trace_flags": Json }; Returns: number
                           },
"grant_finding_set":
{ Args: { "p_finding_id": number,"p_note": string,"p_status": string,"p_version_id": number }; Returns: undefined
                           },
"grant_funder_chain":
{ Args: { "p_funder_id": number }; Returns: (number)[]
                           },
"grant_funder_code_set":
{ Args: { "p_code": string,"p_funder_id": number,"p_source_key": string }; Returns: undefined
                           },
"grant_funder_descendants":
{ Args: { "p_funder_id": number }; Returns: (number)[]
                           },
"grant_funder_event_record":
{ Args: { "p": Json }; Returns: number
                           },
"grant_funder_of":
{ Args: { "p_opportunity_id": number }; Returns: number
                           },
"grant_funder_upsert":
{ Args: { "p": Json }; Returns: number
                           },
"grant_host_turn":
{ Args: { "p_gap_ms": number,"p_host": string,"p_max_ms"?: number }; Returns: number
                           },
"grant_infer_begin":
{ Args: { "p_id": number }; Returns: boolean
                           },
"grant_job_enqueue":
{ Args: { "p_client_id": number,"p_dedupe_key": string,"p_kind": string,"p_payload": Json,"p_run_after": string }; Returns: number
                           },
"grant_job_finish":
{ Args: { "p_error_code": string,"p_id": number,"p_run_after": string,"p_status": string }; Returns: undefined
                           },
"grant_job_requeue":
{ Args: { "p_code": string,"p_id": number,"p_run_after": string }; Returns: number
                           },
"grant_job_status":
{ Args: { "p_client_id": number }; Returns: {
              "attempts": number,"created_at": string,"finished_at": string,"id": number,"kind": string,"last_error_code": string,"run_after": string,"started_at": string,"status": string
            }[]
                           },
"grant_jobs_claim":
{ Args: { "p_limit": number }; Returns: {
              "attempts": number,
"client_id": number | null,
"created_at": string,
"dedupe_key": string | null,
"finished_at": string | null,
"id": number,
"kind": string,
"last_error_code": string | null,
"locked_until": string | null,
"max_attempts": number,
"payload": NonNullable<Json>,
"run_after": string,
"started_at": string | null,
"status": string,
"updated_at": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "grant_jobs"
        isOneToOne: false
        isSetofReturn: true
      } },
"grant_judgement_add":
{ Args: { "p_application_id": number,"p_note": string,"p_outcome": string,"p_requirement_id": number }; Returns: number
                           },
"grant_judgements_waiting":
{ Args: { "p_client_id": number,"p_workspace_id"?: number }; Returns: {
              "application_id": number,"claim": string,"created_at": string,"created_by": string,"fact_id": number,"requirement_id": number,"requirement_text": string,"title": string,"workspace_id": number
            }[]
                           },
"grant_knowledge_item_add":
{ Args: { "p": Json }; Returns: number
                           },
"grant_knowledge_item_auto":
{ Args: { "p": Json }; Returns: number
                           },
"grant_knowledge_item_checked":
{ Args: { "p_code": string,"p_item_id": number }; Returns: undefined
                           },
"grant_knowledge_item_exclude":
{ Args: { "p_id": number,"p_reason": string }; Returns: undefined
                           },
"grant_knowledge_item_review":
{ Args: { "p": Json,"p_id": number }; Returns: undefined
                           },
"grant_knowledge_item_revoke":
{ Args: { "p_id": number }; Returns: undefined
                           },
"grant_knowledge_item_unexclude":
{ Args: { "p_id": number }; Returns: undefined
                           },
"grant_knowledge_playbook_save":
{ Args: { "p": Json }; Returns: number
                           },
"grant_knowledge_search":
{ Args: { "p_filters"?: Json,"p_limit"?: number,"p_query": string }; Returns: {
              "attribution_text": string,"data_origin": string,"heading": string,"headline": string,"item_id": number,"licence_status": string,"retrieved_at": string,"section_id": number,"source_url": string,"superseded_by_title": string,"title": string,"version_label": string
            }[]
                           },
"grant_knowledge_version_save":
{ Args: { "p": Json }; Returns: number
                           },
"grant_milestone_add":
{ Args: { "p_application_id": number,"p_assignee": string,"p_due_at": string,"p_due_tz": string,"p_kind": string,"p_label"?: string }; Returns: number
                           },
"grant_milestone_plan":
{ Args: { "p_application_id": number }; Returns: Json
                           },
"grant_opportunities_seen":
{ Args: { "p_seen_at": string,"p_source_ids": (string)[],"p_source_key": string }; Returns: undefined
                           },
"grant_opportunity_add_staff":
{ Args: { "p": Json }; Returns: number
                           },
"grant_opportunity_review":
{ Args: { "p_id": number,"p_note": string,"p_state": string }; Returns: undefined
                           },
"grant_opportunity_source_missing":
{ Args: { "p_id": number }; Returns: undefined
                           },
"grant_opportunity_upsert":
{ Args: { "p": Json }; Returns: {
              "changed": (string)[],"created": boolean,"id": number
            }[]
                           },
"grant_ops_analytics":
{ Args: { "p_client_id": number,"p_from": string,"p_lead"?: string,"p_to": string }; Returns: Json
                           },
"grant_ops_board":
{ Args: { "p_client_id": number }; Returns: {
              "application_id": number,"checklist_ready": number,"checklist_required": number,"close_at": string,"close_basis": string,"close_date": string,"close_tz": string,"column_key": string,"company": string,"funder_name": string,"grant_title": string,"lead_user_id": string,"next_milestone_due_at": string,"next_milestone_kind": string,"next_milestone_label": string,"next_milestone_tz": string,"opportunity_id": number,"stage": string,"test_data": boolean,"workspace_id": number
            }[]
                           },
"grant_ops_daily":
{ Args: { "p_now": string }; Returns: Json
                           },
"grant_ops_deadlines":
{ Args: { "p_client_id": number,"p_from": string,"p_to": string }; Returns: {
              "application_id": number,"assignee_user_id": string,"at": string,"basis": string,"company": string,"done": boolean,"due_date": string,"grant_title": string,"kind": string,"milestone_kind": string,"milestone_label": string,"test_data": boolean,"tz": string
            }[]
                           },
"grant_ops_my_work":
{ Args: { "p_client_id": number }; Returns: {
              "application_id": number,"at": string,"company": string,"due_date": string,"grant_title": string,"kind": string,"milestone_kind": string,"milestone_label": string,"overdue": boolean,"stage": string,"task_id": number,"test_data": boolean,"tz": string,"version_no": number
            }[]
                           },
"grant_outcome_record":
{ Args: { "p": Json }; Returns: number
                           },
"grant_package_item_accept":
{ Args: { "p_item_id": number }; Returns: undefined
                           },
"grant_package_item_add":
{ Args: { "p_application_id": number,"p_citation_quote"?: string,"p_citation_url"?: string,"p_kind": string,"p_required": boolean,"p_title": string }; Returns: number
                           },
"grant_package_item_set":
{ Args: { "p_grant_document_id": number,"p_item_id": number }; Returns: undefined
                           },
"grant_package_item_waive":
{ Args: { "p_item_id": number,"p_note": string }; Returns: undefined
                           },
"grant_package_items_from_research":
{ Args: { "p_application_id": number,"p_profile_item_ids": (number)[] }; Returns: number
                           },
"grant_package_request":
{ Args: { "p_application_id": number,"p_due_at": string,"p_expires_at": string,"p_item_ids": (number)[] }; Returns: number
                           },
"grant_package_research_items":
{ Args: { "p_application_id": number }; Returns: {
              "added": boolean,"citation_quote": string,"citation_url": string,"kind": string,"profile_item_id": number,"title": string
            }[]
                           },
"grant_packet_flags":
{ Args: { "p_application_id": number }; Returns: Json
                           },
"grant_page_read_open":
{ Args: { "p_grant_document_id": number,"p_workspace_id": number }; Returns: {
              "acked": boolean,"class": string,"client_id": number,"kek_version": string,"mime": string,"policy": string,"storage_path": string,"vault_document_id": number,"wrapped_key": string
            }[]
                           },
"grant_plan_build":
{ Args: { "p_proposal_id": number,"p_skeleton": Json }; Returns: undefined
                           },
"grant_plan_confirm":
{ Args: { "p_proposal_id": number }; Returns: undefined
                           },
"grant_plan_notes_request":
{ Args: { "p_proposal_id": number,"p_section_ids": (number)[] }; Returns: number
                           },
"grant_plan_notes_save":
{ Args: { "p_notes": Json,"p_run_id": number,"p_section_id": number }; Returns: undefined
                           },
"grant_plan_save":
{ Args: { "p_proposal_id": number,"p_sections": Json,"p_unplaced"?: Json }; Returns: undefined
                           },
"grant_profile_approved_for":
{ Args: { "p_agency_id": number,"p_profile_id": number }; Returns: boolean
                           },
"grant_profile_current":
{ Args: { "p_opportunity_id": number }; Returns: number
                           },
"grant_profile_item_add":
{ Args: { "p": Json,"p_profile_id": number }; Returns: number
                           },
"grant_profile_item_remove":
{ Args: { "p_item_id": number,"p_note": string }; Returns: undefined
                           },
"grant_profile_item_search":
{ Args: { "p_filters"?: Json,"p_limit"?: number,"p_query": string }; Returns: {
              "attribution_text": string,"claim_type": string,"data_origin": string,"heading": string,"headline": string,"item_id": number,"licence_status": string,"opportunity_id": number,"part": string,"profile_id": number,"quote": string,"retrieved_at": string,"section_id": number,"source_url": string,"statement": string,"title": string
            }[]
                           },
"grant_profile_review_approve":
{ Args: { "p_profile_id": number }; Returns: undefined
                           },
"grant_profile_review_save":
{ Args: { "p": Json,"p_profile_id": number }; Returns: number
                           },
"grant_profile_save":
{ Args: { "p": Json }; Returns: number
                           },
"grant_profile_supersede":
{ Args: { "p_profile_id": number }; Returns: undefined
                           },
"grant_profile_visible_items":
{ Args: { "p_agency_id"?: number,"p_profile_id": number }; Returns: {
              "award_ids": (number)[],
"builds_on": (number)[],
"char_end": number | null,
"char_start": number | null,
"claim_type": string,
"confidence": string | null,
"created_at": string,
"id": number,
"n": number | null,
"needs_doc_kind": string | null,
"needs_fact_key": string | null,
"occurrences": number | null,
"origin": string,
"owner_agency_id": number | null,
"page": number | null,
"part": string,
"position": number,
"profile_id": number,
"quote": string | null,
"search": unknown,
"section_id": number | null,
"support": string | null,
"text": string,
"updated_at": string,
"value": Json | null
            }[]
                          SetofOptions: {
        from: "*"
        to: "grant_profile_items"
        isOneToOne: false
        isSetofReturn: true
      } },
"grant_program_candidate_add":
{ Args: { "p": Json }; Returns: number
                           },
"grant_program_candidate_set":
{ Args: { "p": Json,"p_id": number }; Returns: undefined
                           },
"grant_program_details_set":
{ Args: { "p": Json,"p_opportunity_id": number }; Returns: undefined
                           },
"grant_program_flag":
{ Args: { "p_flags": (string)[],"p_opportunity_id": number }; Returns: undefined
                           },
"grant_program_queue_count":
{ Args: { "p_client_id": number }; Returns: number
                           },
"grant_program_retire":
{ Args: { "p_opportunity_id": number,"p_reason": string }; Returns: undefined
                           },
"grant_program_verify":
{ Args: { "p": Json }; Returns: number
                           },
"grant_recheck_fanout":
{ Args: { "p_opportunity_id": number }; Returns: number
                           },
"grant_rechecks_waiting":
{ Args: { "p_application_ids": (number)[] }; Returns: number[]
                           },
"grant_record_reads":
{ Args: { "p_application_ids": (number)[] }; Returns: {
              "application_id": number,"asked_at": string,"caller_admin": boolean,"gone": boolean,"nameless": number,"read_after": string,"source_read_at": string,"source_reading": boolean,"unread": boolean
            }[]
                           },
"grant_requirement_add":
{ Args: { "p": Json,"p_opportunity_id": number }; Returns: number
                           },
"grant_requirement_decide":
{ Args: { "p_approve": boolean,"p_id": number,"p_note": string }; Returns: undefined
                           },
"grant_requirement_review_approve":
{ Args: { "p_id": number }; Returns: undefined
                           },
"grant_requirement_review_save":
{ Args: { "p": Json }; Returns: number
                           },
"grant_research_cache_get":
{ Args: { "p_key": string }; Returns: Json
                           },
"grant_research_cache_put":
{ Args: { "p_key": string,"p_output": Json,"p_run_id": number,"p_step": string }; Returns: undefined
                           },
"grant_research_run_add":
{ Args: { "p": Json }; Returns: number
                           },
"grant_retention_assign":
{ Args: { "p_application_id"?: number,"p_event_date": string,"p_on": boolean,"p_policy_id": number,"p_vault_document_id": number,"p_workspace_id": number }; Returns: undefined
                           },
"grant_retention_documents":
{ Args: { "p_client_id": number }; Returns: {
              "company": string,"deciding_policy_ids": (number)[],"due": boolean,"file_name": string,"in_use": boolean,"keep_until": string,"kind": string,"legal_hold": boolean,"policy_ids": (number)[],"unknown": boolean,"vault_document_id": number,"workspace_id": number
            }[]
                           },
"grant_retention_policy_save":
{ Args: { "p_active": boolean,"p_agency_id": number,"p_applies_kind": string,"p_applies_stage"?: string,"p_applies_to": string,"p_basis": string,"p_citation": string,"p_citation_url": string,"p_name": string,"p_period_months": number,"p_policy_id": number,"p_starts_on_event": string }; Returns: number
                           },
"grant_review_counts":
{ Args: { "p_client_id": number }; Returns: Json
                           },
"grant_review_request":
{ Args: { "p_code_findings": Json,"p_proposal_id": number,"p_version_ids": (number)[] }; Returns: number
                           },
"grant_review_save":
{ Args: { "p": Json,"p_review_id": number }; Returns: undefined
                           },
"grant_scan_status":
{ Args: { "p_document_id": number }; Returns: string
                           },
"grant_scan_statuses":
{ Args: { "p_document_ids": (number)[] }; Returns: {
              "document_id": number,"scan_status": string
            }[]
                           },
"grant_section_rebase":
{ Args: { "p_body": Json,"p_flags": Json,"p_section_id": number }; Returns: number
                           },
"grant_section_version_save":
{ Args: { "p_action": string,"p_body": Json,"p_parent_version_id": number,"p_section_id": number,"p_trace_flags": Json }; Returns: number
                           },
"grant_section_version_save_model":
{ Args: { "p_action": string,"p_body": Json,"p_dropped": number,"p_parent_version_id": number,"p_run_id": number,"p_section_id": number,"p_trace_flags": Json }; Returns: number
                           },
"grant_section_write_end":
{ Args: { "p_client_id": number,"p_error": string,"p_reason"?: string,"p_section_id": number }; Returns: undefined
                           },
"grant_section_write_request":
{ Args: { "p_action": string,"p_section_id": number }; Returns: undefined
                           },
"grant_set":
{ Args: { "p_client_id": number,"p_grant": string,"p_on": boolean,"p_user_id": string }; Returns: undefined
                           },
"grant_settings_save":
{ Args: { "p_agency_id": number,"p_unscanned_policy": string }; Returns: undefined
                           },
"grant_settings_services_save":
{ Args: { "p": Json,"p_agency_id": number }; Returns: undefined
                           },
"grant_signoff_add":
{ Args: { "p": Json }; Returns: number
                           },
"grant_source_approve":
{ Args: { "p_key": string,"p_license_note": string,"p_terms_url": string }; Returns: undefined
                           },
"grant_source_check_save":
{ Args: { "p": Json }; Returns: number
                           },
"grant_source_register":
{ Args: { "p": Json }; Returns: string
                           },
"grant_source_rows":
{ Args: Record<PropertyKey, never>; Returns: {
              "data_origin": string,"n": number,"source_key": string
            }[]
                           },
"grant_source_state":
{ Args: { "p_key": string }; Returns: {
              "last_success_at": string,"status": string
            }[]
                           },
"grant_source_usable":
{ Args: { "p_key": string }; Returns: boolean
                           },
"grant_submission_record":
{ Args: { "p": Json }; Returns: number
                           },
"grant_version_begin":
{ Args: { "p_application_id": number,"p_export_ref": number,"p_grant_document_id": number,"p_source": string }; Returns: number
                           },
"grant_version_fingerprint_set":
{ Args: { "p_byte_size": number,"p_fingerprint": string,"p_version_id": number }; Returns: undefined
                           },
"grant_version_from_release":
{ Args: { "p_application_id": number,"p_export_id": number }; Returns: number
                           },
"grant_version_internal_approve":
{ Args: { "p_note": string,"p_version_id": number }; Returns: undefined
                           },
"grant_version_withdraw":
{ Args: { "p_note": string,"p_version_id": number }; Returns: undefined
                           },
"grant_watch_pages":
{ Args: Record<PropertyKey, never>; Returns: {
              "active": boolean,"check_error_code": string,"check_fetched_at": string,"check_flags": (string)[],"check_http_status": number,"check_read": boolean,"id": number,"interval_hours": number,"last_checked_at": string,"next_check_at": string,"opportunity_id": number,"program_retired": boolean,"robots_status": string,"source_key": string,"url": string
            }[]
                           },
"grant_watched_page_add":
{ Args: { "p": Json }; Returns: number
                           },
"grant_watched_page_set":
{ Args: { "p": Json,"p_id": number }; Returns: undefined
                           },
"grant_workspace_archive":
{ Args: { "p_workspace_id": number }; Returns: undefined
                           },
"grant_workspace_contact_set":
{ Args: { "p_contact_id"?: number,"p_workspace_id": number }; Returns: undefined
                           },
"grant_workspace_create":
{ Args: { "p_client_id": number,"p_company_id": number,"p_primary_contact_id"?: number,"p_staff"?: (string)[] }; Returns: number
                           },
"grant_workspace_staff_set":
{ Args: { "p_staff": (string)[],"p_workspace_id": number }; Returns: undefined
                           },
"grant_workspace_unarchive":
{ Args: { "p_workspace_id": number }; Returns: undefined
                           },
"grant_writer_grant_closed":
{ Args: { "p_proposal_id": number }; Returns: boolean
                           },
"grant_writer_input_current":
{ Args: { "p_client_id": number,"p_input_id": number }; Returns: boolean
                           },
"grant_writer_input_seed":
{ Args: { "p_application_id": number,"p_input": Json }; Returns: number
                           },
"grant_writer_input_take":
{ Args: { "p_actor": string,"p_application_id": number,"p_client_id": number,"p_input": Json }; Returns: number
                           },
"grant_writer_request_add":
{ Args: { "p_need": Json,"p_question": string,"p_section_id": number }; Returns: number
                           },
"grant_writer_request_set":
{ Args: { "p_note": string,"p_request_id": number,"p_status": string }; Returns: undefined
                           },
"grant_writer_signoff_add":
{ Args: { "p": Json,"p_proposal_id": number }; Returns: number
                           },
"grant_writing_input_move":
{ Args: { "p_application_id": number }; Returns: number
                           },
"grant_writing_run_add":
{ Args: { "p": Json }; Returns: number
                           },
"grant_writing_stage_move":
{ Args: { "p_application_id": number,"p_export_id"?: number,"p_note": string,"p_to_stage": string }; Returns: undefined
                           },
"grant_writing_start":
{ Args: { "p_application_id": number }; Returns: number
                           },
"health_problem_done":
{ Args: { "p_id": number }; Returns: boolean
                           },
"hq_engine_problems":
{ Args: Record<PropertyKey, never>; Returns: {
              "client_id": number,"problems": number,"reason": string,"workflow_id": number
            }[]
                           },
"import_chunk_claim":
{ Args: { "p_sources": (string)[] }; Returns: {
              "area": string,"file_sha256": string,"id": number,"locked_until": string,"progress": number,"release": string,"source": string,"spec": Json,"trade": string
            }[]
                           },
"import_chunk_stop":
{ Args: { "p_chunk": number,"p_error"?: string,"p_lock": string }; Returns: undefined
                           },
"import_chunks_plan":
{ Args: { "p_parts": Json }; Returns: number
                           },
"import_contacts":
{ Args: { "p_client_id": number,"p_fill_only"?: boolean,"p_rows": Json }; Returns: {
              "contact_id": number,"created": boolean,"idx": number,"tags_dropped": number
            }[]
                           },
"import_due":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"import_overture_wanted":
{ Args: Record<PropertyKey, never>; Returns: {
              "area": Json,"trade": string
            }[]
                           },
"import_run_release":
{ Args: { "p_token": string }; Returns: undefined
                           },
"import_run_take":
{ Args: { "p_seconds": number }; Returns: string
                           },
"invoice_claim":
{ Args: { "p_client_id": number,"p_invoice_id": number,"p_provider": string,"p_request_id": string,"p_tried_at": string }; Returns: Json
                           },
"invoice_closed_by_provider":
{ Args: { "p_client_id": number,"p_provider": string,"p_provider_invoice_id": string,"p_status": string }; Returns: boolean
                           },
"invoice_installments_make":
{ Args: { "p_invoice_id": number }; Returns: number
                           },
"invoice_issue_link":
{ Args: { "p_client_id": number,"p_invoice_id": number,"p_key": string,"p_token_hash": string }; Returns: undefined
                           },
"invoice_link_renew":
{ Args: { "p_client_id": number,"p_invoice_id": number }; Returns: undefined
                           },
"invoice_remove_draft":
{ Args: { "p_actor": string,"p_client_id": number,"p_invoice_id": number,"p_lease"?: string }; Returns: boolean
                           },
"invoice_send_claim":
{ Args: { "p_limit": number }; Returns: {
              "client_id": number,"invoice_id": number,"tries": number
            }[]
                           },
"invoice_send_done":
{ Args: { "p_client_id": number,"p_failed": boolean,"p_invoice_id": number,"p_retry_at"?: string }; Returns: undefined
                           },
"invoice_send_wait":
{ Args: { "p_client_id": number,"p_invoice_id": number,"p_until": string }; Returns: number
                           },
"invoice_totals":
{ Args: { "p_client_id": number,"p_from": string,"p_to": string }; Returns: {
              "cents": number,"invoices": number,"status": string
            }[]
                           },
"invoice_view":
{ Args: { "p_record": boolean,"p_token": string }; Returns: Json
                           },
"invoice_void":
{ Args: { "p_actor": string,"p_client_id": number,"p_invoice_id": number }; Returns: boolean
                           },
"is_platform_owner":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_trifecta_account":
{ Args: { "p_client_id": number }; Returns: boolean
                           },
"lead_fact_add":
{ Args: { "p_client_id": number,"p_lead_id": number,"p_note": string,"p_seen_on": string,"p_text": string }; Returns: number
                           },
"lead_signal_add":
{ Args: { "p_client_id": number,"p_finding_id": number,"p_kind": string,"p_lead_id": number,"p_strength": number }; Returns: number
                           },
"lender_consents_missing":
{ Args: { "p_issuer"?: string,"p_lender_ids": (number)[],"p_opportunity_id": number,"p_product": string }; Returns: (number)[]
                           },
"lender_criteria_sourced":
{ Args: { "p_sources": Json,"p_stated": Json }; Returns: boolean
                           },
"lender_set_status":
{ Args: { "p_lender_id": number,"p_status": string }; Returns: undefined
                           },
"lenders_consent_ask":
{ Args: { "p_issuer"?: string,"p_lender_ids": (number)[],"p_opportunity_id": number,"p_product": string }; Returns: number
                           },
"licence_records_import":
{ Args: { "p_chunk": number,"p_done": boolean,"p_file_sha256"?: string,"p_lock": string,"p_progress": number,"p_rows": Json }; Returns: number
                           },
"link_application_answers":
{ Args: { "p_answers": Json,"p_client_id": number,"p_step": number,"p_token_hash": string }; Returns: undefined
                           },
"link_application_document_begin":
{ Args: { "p_client_id": number,"p_kek_version": string,"p_size": number,"p_token_hash": string,"p_wrapped_key": string }; Returns: {
              "id": number,"storage_path": string
            }[]
                           },
"link_application_sign":
{ Args: { "p_answers_sha256"?: string,"p_client_id": number,"p_document_id": number,"p_page_count": number,"p_session_hash"?: string,"p_sha256": string,"p_token_hash": string }; Returns: Json
                           },
"link_application_text":
{ Args: { "p_client_id": number,"p_lines": (string)[],"p_request_id": number,"p_session_hash"?: string,"p_token_hash": string }; Returns: undefined
                           },
"link_authorize":
{ Args: { "p_client_id": number,"p_ip": string,"p_request_id": number,"p_token_hash": string,"p_user_agent": string }; Returns: number
                           },
"link_close_file":
{ Args: { "p_client_id": number,"p_token_hash": string }; Returns: undefined
                           },
"link_code_message_begin":
{ Args: { "p_body": string,"p_client_id": number,"p_code_hash": string,"p_code_salt": string,"p_subject": string,"p_token_hash": string }; Returns: Json
                           },
"link_code_message_finish":
{ Args: { "p_client_id": number,"p_error_code": string,"p_message_id": number,"p_permanent"?: boolean,"p_provider_id": string }; Returns: undefined
                           },
"link_disclosure_key":
{ Args: { "p_client_id": number,"p_offer_id": number,"p_token_hash": string }; Returns: Json
                           },
"link_disclosure_open":
{ Args: { "p_client_id": number,"p_offer_id": number,"p_token_hash": string }; Returns: Json
                           },
"link_document_begin":
{ Args: { "p_client_id": number,"p_kek_version": string,"p_mime": string,"p_request_id": number,"p_size": number,"p_token_hash": string,"p_wrapped_key": string }; Returns: {
              "class": string,"id": number,"storage_path": string
            }[]
                           },
"link_document_complete":
{ Args: { "p_client_id": number,"p_document_id": number,"p_token_hash": string }; Returns: undefined
                           },
"link_fee_agreement_begin":
{ Args: { "p_client_id": number,"p_kek_version": string,"p_size": number,"p_token_hash": string,"p_wrapped_key": string }; Returns: {
              "id": number,"storage_path": string
            }[]
                           },
"link_fee_agreement_sign":
{ Args: { "p_client_id": number,"p_document_id": number,"p_page_count": number,"p_session_hash"?: string,"p_sha256": string,"p_token_hash": string }; Returns: Json
                           },
"link_held_boxes":
{ Args: { "p_client_id": number,"p_token_hash": string }; Returns: {
              "channel": string,"purpose": string,"since": string
            }[]
                           },
"link_identity_state":
{ Args: { "p_client_id": number,"p_session_hash": string,"p_token_hash": string }; Returns: Json
                           },
"link_identity_try":
{ Args: { "p_client_id": number,"p_hash": string,"p_ip": string,"p_session_hash": string,"p_token_hash": string,"p_user_agent": string }; Returns: string
                           },
"link_items_held":
{ Args: { "p_client_id": number,"p_link_id": number }; Returns: (string)[]
                           },
"link_key":
{ Args: { "p_client_id": number,"p_id": number,"p_kind": string }; Returns: string
                           },
"link_new_link_request":
{ Args: { "p_token_hash": string }; Returns: undefined
                           },
"link_offer_choice":
{ Args: { "p_choice": string,"p_client_id": number,"p_offer_id": number,"p_token_hash": string,"p_user_agent": string }; Returns: undefined
                           },
"link_offer_lenders":
{ Args: { "p_client_id": number,"p_link_id": number }; Returns: {
              "lender": string,"offer_id": number
            }[]
                           },
"link_portal_view":
{ Args: { "p_client_id": number,"p_token_hash": string }; Returns: Json
                           },
"link_preferences_set":
{ Args: { "p_client_id": number,"p_email_marketing": boolean,"p_texts": boolean,"p_token_hash": string }; Returns: undefined
                           },
"link_token_add":
{ Args: { "p_client_id": number,"p_link_id": number,"p_reason": string,"p_token_hash": string }; Returns: undefined
                           },
"link_vault_value_set":
{ Args: { "p_client_id": number,"p_token_hash": string,"p_values": Json }; Returns: Json
                           },
"linkedin_note_mark":
{ Args: { "p_client_id": number,"p_kind": string,"p_note_id": number,"p_reply": string }; Returns: undefined
                           },
"linkedin_note_save":
{ Args: { "p_client_id": number,"p_fact_reasons": Json,"p_fact_result": string,"p_lead_id": number,"p_note": string,"p_profile_url": string,"p_rules_problems": Json,"p_saved_by": string,"p_structure": Json }; Returns: number
                           },
"message_begin":
{ Args: { "p_client_id": number,"p_contact_id": number,"p_send": Json }; Returns: Json
                           },
"message_copies_check":
{ Args: { "p_addresses": (string)[],"p_client_id": number }; Returns: Json
                           },
"message_finish":
{ Args: { "p_client_id": number,"p_error_code": string,"p_message_id": number,"p_provider_ref": string,"p_status": string }; Returns: boolean
                           },
"message_texts":
{ Args: { "p_client_id": number,"p_ids": (number)[] }; Returns: {
              "body": string,"id": number,"subject": string
            }[]
                           },
"move_opportunity":
{ Args: { "p_opportunity_id": number,"p_stage_id": number }; Returns: undefined
                           },
"my_alerts":
{ Args: { "p_client_id": number }; Returns: Json
                           },
"my_google_disconnect":
{ Args: { "p_client_id": number }; Returns: boolean
                           },
"my_google_state_create":
{ Args: { "p_client_id": number }; Returns: string
                           },
"notification_add":
{ Args: { "p_client_id": number,"p_engine_key": string,"p_link": string,"p_text": string,"p_user_id": string,"p_workflow_id"?: number }; Returns: undefined
                           },
"number_buy_claim":
{ Args: { "p_client_id": number }; Returns: string
                           },
"number_buy_release":
{ Args: { "p_claimed_at": string,"p_client_id": number }; Returns: undefined
                           },
"number_calls_set":
{ Args: { "p_actor": string,"p_before": Json,"p_client_id": number,"p_forward_to": (string)[],"p_greeting": string,"p_phone_number_id": number,"p_record_calls"?: boolean,"p_record_notice"?: string,"p_ring_seconds": number,"p_transcribe_calls"?: boolean,"p_voice_on": boolean }; Returns: undefined
                           },
"number_port_start":
{ Args: { "p_client_id": number,"p_number": string }; Returns: undefined
                           },
"number_port_step_set":
{ Args: { "p_client_id": number,"p_done": boolean,"p_note": string,"p_number": string,"p_step": string }; Returns: undefined
                           },
"number_voice_before":
{ Args: { "p_client_id": number,"p_phone_number_id": number }; Returns: Json
                           },
"oauth_state_consume":
{ Args: { "p_state": string }; Returns: {
              "client_id": number,"provider": string,"scopes": (string)[]
            }[]
                           },
"oauth_state_create":
{ Args: { "p_client_id": number,"p_provider": string,"p_scopes": (string)[] }; Returns: string
                           },
"offer_choice_record":
{ Args: { "p_choice": string,"p_note": string,"p_offer_id": number }; Returns: undefined
                           },
"offer_choice_undo":
{ Args: { "p_offer_id": number }; Returns: undefined
                           },
"offer_publish":
{ Args: { "p_disclosure_document_id": number,"p_expires_at"?: string,"p_no_disclosure_reason": string,"p_offer_id": number }; Returns: number
                           },
"outbound_block_add":
{ Args: { "p_client_id": number,"p_kind": string,"p_value": string }; Returns: undefined
                           },
"outbound_candidates":
{ Args: { "p_area"?: string,"p_client_id": number,"p_limit": number,"p_run_id": number }; Returns: {
              "address": string,"area": string,"brand": string,"category": string,"city": string,"domain": string,"drop_reason": string,"id": number,"licence_lines": (string)[],"licences": Json,"name": string,"operating_status": string,"phone_e164": string,"postal": string,"release": string,"source_id": string,"state": string,"website": string
            }[]
                           },
"outbound_expire":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"outbound_find_runs":
{ Args: Record<PropertyKey, never>; Returns: {
              "client_id": number,"run_id": number
            }[]
                           },
"outbound_first_email_due":
{ Args: { "p_client_id": number,"p_limit": number,"p_run_id": number }; Returns: (number)[]
                           },
"outbound_first_email_failed":
{ Args: { "p_client_id": number,"p_lead_ids": (number)[] }; Returns: (number)[]
                           },
"outbound_held_end":
{ Args: { "p_at": string }; Returns: number
                           },
"outbound_lead_blocked":
{ Args: { "p_client_id": number,"p_lead_id": number }; Returns: Json
                           },
"outbound_lead_contact":
{ Args: { "p_client_id": number,"p_lead_id": number }; Returns: number
                           },
"outbound_lead_decide":
{ Args: { "p_client_id": number,"p_decision": string,"p_lead_id": number,"p_licence_board": string,"p_licence_number": string,"p_note": string,"p_reason": string }; Returns: undefined
                           },
"outbound_lead_erase":
{ Args: { "p_client_id": number,"p_lead_id": number,"p_remove_crm"?: boolean }; Returns: Json
                           },
"outbound_lead_place_set":
{ Args: { "p_client_id": number,"p_lead_id": number,"p_place_id": string }; Returns: undefined
                           },
"outbound_lead_ready":
{ Args: { "p_client_id": number,"p_lead_id": number,"p_signals": Json,"p_strength": number,"p_tier": string }; Returns: boolean
                           },
"outbound_leads_add":
{ Args: { "p_client_id": number,"p_lead": Json,"p_run_id": number }; Returns: number
                           },
"outbound_leads_move":
{ Args: { "p_client_id": number,"p_from": number,"p_lead_ids": (number)[],"p_to": number }; Returns: Json
                           },
"outbound_release":
{ Args: { "p_at": string }; Returns: number
                           },
"outbound_run_lease":
{ Args: { "p_client_id": number,"p_run_id": number,"p_seconds": number,"p_token": string }; Returns: string
                           },
"outbound_run_move":
{ Args: { "p_client_id": number,"p_run_id": number,"p_to": string }; Returns: undefined
                           },
"outbound_run_notice":
{ Args: { "p_client_id": number,"p_key": string,"p_kind": string,"p_run_id": number }; Returns: undefined
                           },
"outbound_run_plan_set":
{ Args: { "p_area_key": string,"p_client_id": number,"p_run_id": number,"p_warn": boolean }; Returns: undefined
                           },
"outbound_run_save":
{ Args: { "p_client_id": number,"p_run": Json }; Returns: number
                           },
"outbound_run_start_problems":
{ Args: { "p_client_id": number,"p_run_id": number }; Returns: (string)[]
                           },
"outbound_seen_add":
{ Args: { "p_client_id": number,"p_lead_id": number,"p_place_record_ids": (number)[] }; Returns: undefined
                           },
"outbound_send_now":
{ Args: { "p_client": number,"p_message": number }; Returns: undefined
                           },
"outbound_state_settings":
{ Args: { "p_client_id": number }; Returns: Json
                           },
"outbound_supply":
{ Args: { "p_client_id": number,"p_run_id": number }; Returns: {
              "area": string,"candidates": number
            }[]
                           },
"outbound_waiting":
{ Args: { "p_client_id": number }; Returns: {
              "approved_at": string,"approved_by": string,"business": string,"can_send": boolean,"check_id": number,"ends_at": string,"failed": string,"held": string,"held_until": string,"lead_id": number,"mailbox": string,"mailbox_id": number,"paused": string,"sent_by": string,"step": number
            }[]
                           },
"outreach_answer_later_set":
{ Args: { "p_at": string,"p_check_id": number,"p_client_id": number,"p_code": string,"p_link_hash": string,"p_try": string }; Returns: undefined
                           },
"outreach_answer_link":
{ Args: { "p_check_id": number,"p_client_id": number }; Returns: boolean
                           },
"outreach_answer_send":
{ Args: { "p_check_id": number,"p_client_id": number,"p_link_hash": string }; Returns: Json
                           },
"outreach_answer_send_cancel":
{ Args: { "p_check_id": number,"p_client_id": number }; Returns: undefined
                           },
"outreach_answer_send_later":
{ Args: { "p_check_id": number,"p_client_id": number,"p_link_hash": string }; Returns: Json
                           },
"outreach_answers_due":
{ Args: { "p_at": string }; Returns: {
              "check_id": number,"client_id": number
            }[]
                           },
"outreach_attention":
{ Args: { "p_client_id": number }; Returns: Json
                           },
"outreach_bounce_record":
{ Args: { "p_bounce": Json,"p_client_id": number,"p_mailbox_id": number }; Returns: boolean
                           },
"outreach_callback_rebuilds":
{ Args: Record<PropertyKey, never>; Returns: {
              "audit_id": number,"call_id": number,"client_id": number,"zone": string
            }[]
                           },
"outreach_callback_rebuilt":
{ Args: { "p_call_id": number,"p_client_id": number }; Returns: undefined
                           },
"outreach_callback_set":
{ Args: { "p_call_id": number,"p_checked_until": string,"p_client_id": number,"p_lead_id": number,"p_reply_at": string }; Returns: number
                           },
"outreach_callback_watch":
{ Args: Record<PropertyKey, never>; Returns: {
              "call_id": number,"calls": Json,"client_id": number,"lead_id": number,"phone10": string,"placed_at": string,"zone": string
            }[]
                           },
"outreach_check_save":
{ Args: { "p_body": string,"p_client_id": number,"p_company_name": string,"p_content_sha256": string,"p_edited_by"?: string,"p_enrollment_id": number,"p_fact_input_sha256"?: string,"p_fact_reasons": Json,"p_fact_result": string,"p_kind": string,"p_lead_id": number,"p_node_id": string,"p_previous_message_id": number,"p_reply_message_id": number,"p_rules_problems": Json,"p_rules_result": string,"p_sender_id": string,"p_step": number,"p_structure": Json,"p_subject": string,"p_visit_no": number }; Returns: number
                           },
"outreach_checks_stale":
{ Args: { "p_check_ids": (number)[],"p_client_id": number }; Returns: (number)[]
                           },
"outreach_costs_set":
{ Args: { "p_client_id": number,"p_domains_cents": number,"p_seats_cents": number,"p_seeds_cents": number }; Returns: undefined
                           },
"outreach_domain_keep":
{ Args: { "p_client_id": number,"p_domain_id": number }; Returns: undefined
                           },
"outreach_domain_retire":
{ Args: { "p_client_id": number,"p_domain_id": number }; Returns: undefined
                           },
"outreach_draft_approve":
{ Args: { "p_check_id": number,"p_client_id": number }; Returns: undefined
                           },
"outreach_draft_call_settle":
{ Args: { "p_call_id": number,"p_check_id": number,"p_client_id": number,"p_outcome": string }; Returns: undefined
                           },
"outreach_draft_call_take":
{ Args: { "p_attempt": number,"p_client_id": number,"p_enrollment_id": number,"p_lead_id": number,"p_node_id": string,"p_step": number,"p_visit_no": number }; Returns: number
                           },
"outreach_draft_calls":
{ Args: { "p_client_id": number,"p_enrollment_id": number,"p_lead_id": number,"p_node_id": string,"p_step": number,"p_visit_no": number }; Returns: Json
                           },
"outreach_draft_revise":
{ Args: { "p_check_id": number,"p_client_id": number,"p_structure": Json }; Returns: Json
                           },
"outreach_gate_apply":
{ Args: { "p_client_id": number,"p_counts": Json,"p_domain_id": number,"p_gate": number,"p_result": string,"p_round": number }; Returns: undefined
                           },
"outreach_gate2_choose":
{ Args: { "p_choice": string,"p_client_id": number,"p_domain_id": number }; Returns: undefined
                           },
"outreach_gates_read":
{ Args: { "p_at": string }; Returns: {
              "checked_at": string,"client_id": number,"cohort": Json,"decided": (number)[],"domain_id": number,"gate1": Json,"gate1_round": number,"gate2_round": number,"gate2_sends": number,"gate2_size": number,"sends": number,"zone": string
            }[]
                           },
"outreach_grading_read":
{ Args: { "p_answers": Json }; Returns: {
              "client_id": number,"hook": string,"phrase": string,"replies": number,"run_id": number,"sample_body": string,"sample_structure": Json,"sends": number,"step": number,"with_replies": number,"with_sends": number
            }[]
                           },
"outreach_grading_week_release":
{ Args: { "p_week": string }; Returns: undefined
                           },
"outreach_grading_week_take":
{ Args: { "p_week": string }; Returns: boolean
                           },
"outreach_health_read":
{ Args: { "p_at": string,"p_client_id"?: number }; Returns: {
              "client_id": number,"connected_at": string,"domain": string,"domain_id": number,"gate_failed": boolean,"health_checked_at": string,"mailbox_id": number,"paused": boolean,"paused_kind": string,"ramp_at": string,"ramp_cap": number,"read_at": string,"readable": boolean,"seed_required": boolean,"signals": Json,"slowed_reason": string,"slowed_until": string,"zone": string
            }[]
                           },
"outreach_later_due":
{ Args: { "p_at": string }; Returns: {
              "audit_started_at": string,"audit_status": string,"client_id": number,"company_id": number,"day_start": string,"message_id": number,"pack_key": string,"url": string
            }[]
                           },
"outreach_link_thread":
{ Args: { "p_client_id": number,"p_thread": string,"p_token": string }; Returns: boolean
                           },
"outreach_mode_set":
{ Args: { "p_client_id": number,"p_mode": string }; Returns: undefined
                           },
"outreach_poll_due":
{ Args: { "p_at": string }; Returns: {
              "client_id": number,"mailbox_id": number
            }[]
                           },
"outreach_poll_failed":
{ Args: { "p_client_id": number,"p_mailbox_id": number,"p_reason": string }; Returns: boolean
                           },
"outreach_poll_message_failed":
{ Args: { "p_client_id": number,"p_gmail_id": string,"p_mailbox_id": number,"p_reason": string }; Returns: boolean
                           },
"outreach_postal_set":
{ Args: { "p_address": string,"p_client_id": number }; Returns: undefined
                           },
"outreach_rate_set":
{ Args: { "p_cents": number,"p_client_id": number }; Returns: undefined
                           },
"outreach_reply_record":
{ Args: { "p_client_id": number,"p_mailbox_id": number,"p_reply": Json }; Returns: Json
                           },
"outreach_reply_relabel":
{ Args: { "p_client_id": number,"p_label": string,"p_message_id": number }; Returns: undefined
                           },
"outreach_reply_settle":
{ Args: { "p_client_id": number,"p_label": string,"p_label_by": string,"p_message_id": number }; Returns: string
                           },
"outreach_reply_wait":
{ Args: { "p_client_id": number,"p_message_id": number,"p_until": string }; Returns: undefined
                           },
"outreach_results":
{ Args: { "p_client_id": number,"p_run_id"?: number }; Returns: Json
                           },
"outreach_review_queue":
{ Args: { "p_client_id": number,"p_limit"?: number }; Returns: Json
                           },
"outreach_senders":
{ Args: { "p_client_id": number,"p_user_ids": (string)[] }; Returns: {
              "first_name": string,"name": string,"user_id": string
            }[]
                           },
"outreach_sending_today":
{ Args: { "p_client_id": number }; Returns: {
              "held": Json,"mailbox_id": number,"movable": Json,"next_at": string,"room": number,"seed_required": boolean,"sent_today": number
            }[]
                           },
"outreach_source_lift":
{ Args: { "p_client_id": number,"p_source": string }; Returns: undefined
                           },
"outreach_source_stops_apply":
{ Args: { "p_at": string }; Returns: number
                           },
"outreach_stop_blocks":
{ Args: { "p_client_id": number }; Returns: {
              "kept_by": string,"liftable": boolean,"message_id": number
            }[]
                           },
"outreach_stop_lift":
{ Args: { "p_client_id": number,"p_label": string,"p_message_id": number }; Returns: undefined
                           },
"outreach_stop_set":
{ Args: { "p_client_id": number,"p_stopped": boolean }; Returns: undefined
                           },
"outreach_suggestion_add":
{ Args: { "p_client_id": number,"p_counts": Json,"p_now": string,"p_phrase": string,"p_run_id": number,"p_step": number,"p_suggested": string,"p_week": string }; Returns: boolean
                           },
"outreach_suggestion_decide":
{ Args: { "p_client_id": number,"p_suggestion_id": number,"p_use": boolean }; Returns: undefined
                           },
"outreach_unsubscribe":
{ Args: { "p_token": string }; Returns: undefined
                           },
"outreach_voice_save":
{ Args: { "p_client_id": number,"p_voice": Json }; Returns: undefined
                           },
"outreach_warning_fallback":
{ Args: { "p_client_id": number }; Returns: boolean
                           },
"outreach_yes_start":
{ Args: { "p_client_id": number,"p_message_id": number }; Returns: Json
                           },
"override_delete":
{ Args: { "p_id": number }; Returns: undefined
                           },
"override_save":
{ Args: { "p_id": number,"p_override": Json,"p_schedule_id": number }; Returns: number
                           },
"own_agency_client":
{ Args: { "p_client_id": number }; Returns: boolean
                           },
"owner_link_ask":
{ Args: { "p_contact_id": number,"p_opportunity_id": number }; Returns: number
                           },
"package_check":
{ Args: { "p_issuer"?: string,"p_lender_id": number,"p_opportunity_id": number,"p_product": string }; Returns: Json
                           },
"palette_search":
{ Args: { "p_client_id"?: number,"p_q": string }; Returns: {
              "client_id": number,"client_name": string,"deal_name": string,"email": string,"first_name": string,"id": number,"kind": string,"last_name": string,"phone": string,"pipeline_name": string,"stage_name": string,"value_cents": number
            }[]
                           },
"partner_add":
{ Args: { "p_client_id": number,"p_earns_commission"?: boolean,"p_email": string,"p_kind": string,"p_name": string,"p_person_name": string }; Returns: Json
                           },
"partner_application_confirm":
{ Args: { "p_code": string,"p_token_hash": string }; Returns: Json
                           },
"partner_application_decide":
{ Args: { "p_application_id": number,"p_approve": boolean }; Returns: Json
                           },
"partner_application_submit":
{ Args: { "p_code": string,"p_company": string,"p_email": string,"p_ip": string,"p_name": string,"p_phone": string,"p_token_hash": string }; Returns: Json
                           },
"partner_can_send":
{ Args: { "p_code": string,"p_session_hash": string }; Returns: string
                           },
"partner_claim_decide":
{ Args: { "p_approve": boolean,"p_client_id": number,"p_referral_id": number }; Returns: undefined
                           },
"partner_document_send":
{ Args: { "p_client_id": number,"p_expires_at": string,"p_kind": string,"p_partner_id": number }; Returns: number
                           },
"partner_documents_on_file":
{ Args: { "p_client_id": number }; Returns: {
              "agreement": boolean,"partner_id": number,"tin": boolean,"w9": boolean
            }[]
                           },
"partner_documents_read":
{ Args: { "p_code": string,"p_session_hash": string }; Returns: Json
                           },
"partner_documents_save":
{ Args: { "p_agreement_template_id": number,"p_client_id": number,"p_unpaid_agreement_template_id"?: number,"p_w9_template_id": number }; Returns: undefined
                           },
"partner_earnings_read":
{ Args: { "p_code": string,"p_month": string,"p_session_hash": string }; Returns: Json
                           },
"partner_file_read":
{ Args: { "p_code": string,"p_referral_id": number,"p_session_hash": string }; Returns: Json
                           },
"partner_file_submit":
{ Args: { "p_code": string,"p_consent": Json,"p_file": Json,"p_ip": string,"p_session_hash": string }; Returns: Json
                           },
"partner_link_issue":
{ Args: { "p_actor": string,"p_client_id": number,"p_token_hash": string,"p_user_id": number }; Returns: Json
                           },
"partner_notice_done":
{ Args: { "p_error": string,"p_id": number,"p_sent": boolean }; Returns: undefined
                           },
"partner_notices_claim":
{ Args: { "p_limit": number }; Returns: {
              "business": string,"client_id": number,"code": string,"detail": Json,"id": number,"kind": string,"person": string,"program": string,"referral_id": number,"to_email": string
            }[]
                           },
"partner_portal_try":
{ Args: { "p_code": string,"p_session_hash": string }; Returns: boolean
                           },
"partner_program_save":
{ Args: { "p_client_id": number,"p_kind": string,"p_name": string }; Returns: number
                           },
"partner_referral_confirm_read":
{ Args: { "p_code": string,"p_token_hash": string }; Returns: Json
                           },
"partner_referral_confirm_sent":
{ Args: { "p_referral_id": number }; Returns: undefined
                           },
"partner_referral_link_read":
{ Args: { "p_code": string,"p_ref_code": string }; Returns: Json
                           },
"partner_referral_owner_confirm":
{ Args: { "p_code": string,"p_consent": Json,"p_token_hash": string }; Returns: boolean
                           },
"partner_referral_submit":
{ Args: { "p_code": string,"p_confirm_hash": string,"p_consent": Json,"p_ref_code": string,"p_referral": Json,"p_session_hash": string }; Returns: Json
                           },
"partner_referrals_list":
{ Args: { "p_code": string,"p_limit": number,"p_offset": number,"p_search": string,"p_session_hash": string }; Returns: Json
                           },
"partner_session_read":
{ Args: { "p_code": string,"p_session_hash": string }; Returns: Json
                           },
"partner_set_commission":
{ Args: { "p_client_id": number,"p_earns": boolean,"p_partner_id": number }; Returns: undefined
                           },
"partner_set_status":
{ Args: { "p_client_id": number,"p_partner_id": number,"p_status": string }; Returns: undefined
                           },
"partner_sign_in_confirm":
{ Args: { "p_code": string,"p_session_hash": string,"p_token_hash": string }; Returns: boolean
                           },
"partner_sign_in_request":
{ Args: { "p_code": string,"p_email": string,"p_ip": string,"p_token_hash": string }; Returns: Json
                           },
"partner_sign_out":
{ Args: { "p_code": string,"p_session_hash": string }; Returns: undefined
                           },
"partner_signup_set":
{ Args: { "p_client_id": number,"p_on": boolean }; Returns: boolean
                           },
"partner_tin_save":
{ Args: { "p_ciphertext": string,"p_code": string,"p_contact_id": number,"p_kek_version": string,"p_kind": string,"p_last4": string,"p_session_hash": string,"p_wrapped_key": string }; Returns: string
                           },
"partner_update":
{ Args: { "p_client_id": number,"p_kind": string,"p_name": string,"p_partner_id": number }; Returns: undefined
                           },
"partner_upload_begin":
{ Args: { "p_code": string,"p_kek_version": string,"p_mime": string,"p_referral_id": number,"p_request_id": number,"p_session_hash": string,"p_size": number,"p_wrapped_key": string }; Returns: {
              "class": string,"id": number,"storage_path": string
            }[]
                           },
"partner_upload_complete":
{ Args: { "p_code": string,"p_document_id": number,"p_session_hash": string }; Returns: undefined
                           },
"partner_upload_path":
{ Args: { "p_code": string,"p_document_id": number,"p_session_hash": string }; Returns: {
              "client_id": number,"storage_path": string
            }[]
                           },
"partner_user_update":
{ Args: { "p_client_id": number,"p_email": string,"p_name": string,"p_user_id": number }; Returns: undefined
                           },
"payment_disputed":
{ Args: { "p_client_id": number,"p_provider": string,"p_provider_payment_id": string }; Returns: boolean
                           },
"payment_record":
{ Args: { "p_client_id": number,"p_event": Json }; Returns: number
                           },
"payment_record_manual":
{ Args: { "p_amount_cents": number,"p_invoice_id": number,"p_method": string,"p_note": string }; Returns: number
                           },
"payment_refund_once":
{ Args: { "p_at": string,"p_cents": number,"p_client_id": number,"p_payment_ref": string,"p_provider": string,"p_refund_id": string }; Returns: number
                           },
"payment_summary":
{ Args: { "p_client_id": number,"p_from": string,"p_to": string }; Returns: {
              "collected_cents": number,"payments": number,"recovered_cents": number,"refunded_cents": number
            }[]
                           },
"payment_void_manual":
{ Args: { "p_payment_id": number }; Returns: undefined
                           },
"payout_record":
{ Args: { "p_client_id": number,"p_line_ids": (number)[],"p_method": string,"p_paid_on": string,"p_partner_id": number,"p_reference": string,"p_total_cents": number }; Returns: number
                           },
"payout_void":
{ Args: { "p_client_id": number,"p_payout_id": number,"p_reason": string }; Returns: undefined
                           },
"person_google_account_shared":
{ Args: { "p_client_id": number,"p_user": string }; Returns: boolean
                           },
"person_google_connected":
{ Args: { "p_account": string,"p_client_id": number,"p_scopes": (string)[],"p_secret": string,"p_user": string }; Returns: undefined
                           },
"person_google_failed":
{ Args: { "p_client_id": number,"p_code": string,"p_user": string }; Returns: boolean
                           },
"person_google_secret_read":
{ Args: { "p_client_id": number,"p_user": string }; Returns: string
                           },
"phone_number_default_set":
{ Args: { "p_phone_number_id": number }; Returns: undefined
                           },
"phone_number_label_set":
{ Args: { "p_label": string,"p_phone_number_id": number }; Returns: undefined
                           },
"phone_number_member_set":
{ Args: { "p_phone_number_id": number,"p_user_id": string }; Returns: undefined
                           },
"pipeline_board_cards":
{ Args: { "p_before"?: number,"p_client_id": number,"p_per_stage"?: number,"p_pipeline_id": number,"p_stage_id"?: number }; Returns: {
              "contact_id": number,"email": string,"first_name": string,"id": number,"last_name": string,"name": string,"owner_user_id": string,"partner_name": string,"phone": string,"stage_entered_at": string,"stage_id": number,"status": string,"value_cents": number
            }[]
                           },
"pipeline_stage_totals":
{ Args: { "p_client_id": number,"p_pipeline_id": number }; Returns: {
              "deals": number,"stage_id": number,"value_cents": number
            }[]
                           },
"place_records_for_area":
{ Args: { "p_area": string,"p_client_id": number }; Returns: {
              "address": string,"brand": string,"category": string,"city": string,"confidence": number,"domain": string,"id": number,"licence_lines": (string)[],"name": string,"operating_status": string,"phone_e164": string,"postal": string,"release": string,"state": string,"website": string
            }[]
                           },
"place_records_import":
{ Args: { "p_chunk": number,"p_done": boolean,"p_lock": string,"p_progress": number,"p_rows": Json }; Returns: number
                           },
"platform_app_origin_set":
{ Args: { "p_origin": string }; Returns: undefined
                           },
"platform_brand":
{ Args: Record<PropertyKey, never>; Returns: {
              "logo_url": string,"name": string,"support_email": string,"support_phone": string
            }[]
                           },
"platform_brand_set":
{ Args: { "p_logo_url": string,"p_name": string,"p_support_email": string,"p_support_phone": string }; Returns: undefined
                           },
"platform_owner_set":
{ Args: { "p_agency_id": number }; Returns: undefined
                           },
"postmaster_entry_save":
{ Args: { "p_client_id": number,"p_domain_id": number,"p_rate": number,"p_week_start": string }; Returns: undefined
                           },
"postmaster_weeks":
{ Args: { "p_client_id": number }; Returns: string[]
                           },
"program_mark_submitted":
{ Args: { "p_program_id": number }; Returns: number
                           },
"proposal_issue_token":
{ Args: { "p_client_id": number,"p_proposal_id": number,"p_token_hash": string }; Returns: undefined
                           },
"proposal_send":
{ Args: { "p_content": Json,"p_proposal_id": number,"p_valid_until": string }; Returns: Json
                           },
"proposal_view":
{ Args: { "p_record": boolean,"p_token": string }; Returns: Json
                           },
"provider_event_done":
{ Args: { "p_client_id": number,"p_event_id": string,"p_provider": string }; Returns: undefined
                           },
"provider_event_seen":
{ Args: { "p_client_id": number,"p_event_id": string,"p_provider": string }; Returns: boolean
                           },
"provider_request_begin":
{ Args: { "p_client_id": number,"p_provider": string,"p_request_key": string }; Returns: string
                           },
"provider_request_finish":
{ Args: { "p_client_id": number,"p_provider": string,"p_request_key": string,"p_status": string }; Returns: boolean
                           },
"receptionist_book":
{ Args: { "p_address": string,"p_calendar": number,"p_client_id": number,"p_gen": number,"p_phone": string,"p_service": number,"p_session": string,"p_starts_at": string }; Returns: number
                           },
"receptionist_field_set":
{ Args: { "p_client_id": number,"p_gen": number,"p_key": string,"p_session": string,"p_value": Json }; Returns: string
                           },
"receptionist_find_times":
{ Args: { "p_client_id": number,"p_from_day": string,"p_gen": number,"p_service": number,"p_session": string }; Returns: {
              "address": boolean,"calendar_id": number,"fee": boolean,"service_id": number,"starts_at": string
            }[]
                           },
"receptionist_gap_add":
{ Args: { "p_client_id": number,"p_gen": number,"p_message_id": number,"p_question": string,"p_session": string,"p_source": string }; Returns: number
                           },
"receptionist_gap_answer":
{ Args: { "p_answer": string,"p_client_id": number,"p_id": number,"p_question": string }; Returns: number
                           },
"receptionist_gap_dismiss":
{ Args: { "p_client_id": number,"p_id": number }; Returns: undefined
                           },
"receptionist_in_check":
{ Args: { "p_client_id": number,"p_from": string,"p_number_id": number }; Returns: string
                           },
"receptionist_key_answered":
{ Args: { "p_client_id": number,"p_session": string }; Returns: boolean
                           },
"receptionist_key_rotate":
{ Args: { "p_client_id": number,"p_session": string }; Returns: string
                           },
"receptionist_knowledge_refresh_claim":
{ Args: { "p_limit": number }; Returns: {
              "business": string,"client_id": number,"id": number,"pack_key": string,"source_url": string
            }[]
                           },
"receptionist_knowledge_refresh_save":
{ Args: { "p_body": string,"p_client_id": number,"p_code": string,"p_id": number,"p_title": string }; Returns: string
                           },
"receptionist_knowledge_remove":
{ Args: { "p_client_id": number,"p_id": number }; Returns: undefined
                           },
"receptionist_knowledge_save":
{ Args: { "p_body": string,"p_client_id": number,"p_id": number,"p_kind": string,"p_on": boolean,"p_question": string,"p_refresh": string,"p_source_url": string,"p_title": string }; Returns: number
                           },
"receptionist_knowledge_set":
{ Args: { "p_client_id": number,"p_id": number,"p_on": boolean,"p_refresh": string }; Returns: undefined
                           },
"receptionist_message_take":
{ Args: { "p_client_id": number,"p_gen": number,"p_session": string,"p_value": string }; Returns: number
                           },
"receptionist_session_begin":
{ Args: { "p_call_id": number,"p_client_id": number,"p_from": string }; Returns: Json
                           },
"receptionist_session_end":
{ Args: { "p_client_id": number,"p_end": Json,"p_gen": number,"p_session": string }; Returns: number
                           },
"receptionist_socket_claim":
{ Args: { "p_account_sid": string,"p_call_sid": string,"p_client_id": number,"p_key": string,"p_session": string }; Returns: number
                           },
"receptionist_socket_close":
{ Args: { "p_client_id": number,"p_gen": number,"p_session": string }; Returns: boolean
                           },
"receptionist_text_begin":
{ Args: { "p_answer": string,"p_client_id": number,"p_gen": number,"p_kind": string,"p_question": string,"p_service": number,"p_session": string }; Returns: Json
                           },
"receptionist_text_held":
{ Args: { "p_client_id": number,"p_gen": number,"p_kind": string,"p_service": number,"p_session": string }; Returns: number
                           },
"receptionist_text_save":
{ Args: { "p_brain": Json,"p_client_id": number,"p_gen": number,"p_session": string,"p_turns": Json }; Returns: undefined
                           },
"receptionist_texts_page":
{ Args: { "p_slug": string }; Returns: Json
                           },
"receptionist_workflow_start":
{ Args: { "p_client_id": number,"p_gen": number,"p_session": string,"p_workflow_id": number }; Returns: string
                           },
"remove_member":
{ Args: { "p_member_id": number }; Returns: undefined
                           },
"renewal_start":
{ Args: { "p_opportunity_id": number }; Returns: number
                           },
"reply_suggest_take":
{ Args: { "p_client_id": number }; Returns: boolean
                           },
"resend_event":
{ Args: { "p_bounce_type": string,"p_client_id": number,"p_email_id": string,"p_event_id": string,"p_to": string,"p_type": string }; Returns: string
                           },
"results_email_claim":
{ Args: { "p_limit": number }; Returns: {
              "client_id": number,"month": string,"tries": number,"user_id": string
            }[]
                           },
"results_email_done":
{ Args: { "p_client_id": number,"p_code"?: string,"p_month": string,"p_outcome": string,"p_user_id": string }; Returns: undefined
                           },
"results_email_gate":
{ Args: { "p_client_id": number,"p_email": string,"p_sender_client_id": number,"p_user_id": string }; Returns: string
                           },
"results_email_set":
{ Args: { "p_client_id": number,"p_on": boolean }; Returns: undefined
                           },
"results_email_status":
{ Args: { "p_client_id": number }; Returns: {
              "alert_client_id": number,"alert_client_name": string,"demo": boolean,"emailed": boolean,"last_code": string,"last_month": string,"last_sent_at": string,"last_status": string,"owner": boolean,"sender": boolean
            }[]
                           },
"results_month":
{ Args: { "p_client_id": number,"p_month": string }; Returns: Json
                           },
"review_auto_reply_set":
{ Args: { "p_client_id": number,"p_on": boolean }; Returns: undefined
                           },
"review_locations_set":
{ Args: { "p_actor": string,"p_client_id": number,"p_locations": Json }; Returns: undefined
                           },
"review_replied":
{ Args: { "p_actor": string,"p_client_id": number,"p_review_id": number,"p_state": string,"p_text": string }; Returns: undefined
                           },
"reviews_record":
{ Args: { "p_after": string,"p_client_id": number,"p_location_ref": string,"p_reviews": Json }; Returns: number
                           },
"ring_to":
{ Args: { "n": Omit<Database["public"]['Tables']["phone_numbers"]['Row'], Database["public"]['Tables']["phone_numbers"]['ComputedFields']> }; Returns: (string)[]
                           },
"save_incident_notices":
{ Args: { "p_cleared": (string)[],"p_id": number,"p_set": Json }; Returns: number
                           },
"save_readiness_inputs":
{ Args: { "p_client_id": number,"p_contact_id": number,"p_inputs": Json }; Returns: number
                           },
"schedule_delete":
{ Args: { "p_id": number }; Returns: undefined
                           },
"schedule_save":
{ Args: { "p_client_id": number,"p_id": number,"p_schedule": Json }; Returns: number
                           },
"scheduled_message_add":
{ Args: { "p_bcc": (string)[],"p_body": string,"p_cc": (string)[],"p_channel": string,"p_contact_id": number,"p_from_number": string,"p_send_at": string,"p_subject": string }; Returns: Json
                           },
"scheduled_message_cancel":
{ Args: { "p_id": number }; Returns: undefined
                           },
"scheduled_message_done":
{ Args: { "p_client_id": number,"p_error_code": string,"p_id": number,"p_lock": string,"p_message_id": number,"p_status": string,"p_until": string }; Returns: boolean
                           },
"scheduled_message_edit":
{ Args: { "p_bcc": (string)[],"p_body": string,"p_cc": (string)[],"p_id": number,"p_send_at": string,"p_subject": string }; Returns: Json
                           },
"scheduled_message_texts":
{ Args: { "p_client_id": number,"p_ids": (number)[] }; Returns: {
              "body": string,"id": number,"subject": string
            }[]
                           },
"scheduled_messages_claim":
{ Args: { "p_limit": number }; Returns: {
              "ai_assist": string | null,
"ai_nonce": string | null,
"amounts_kept": boolean,
"attempts": number,
"bcc": (string)[],
"body": string,
"cc": (string)[],
"channel": string,
"client_id": number,
"contact_id": number,
"conversation_id": number,
"created_at": string,
"created_by": string,
"error_code": string | null,
"from_number": string | null,
"id": number,
"locked_until": string | null,
"recipient": string | null,
"request_id": string,
"send_at": string,
"sent_message_id": number | null,
"status": string,
"subject": string,
"updated_at": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "scheduled_messages"
        isOneToOne: false
        isSetofReturn: true
      } },
"search_contacts":
{ Args: { "p_after"?: number,"p_before"?: number,"p_client_id": number,"p_leads_from"?: string,"p_leads_to"?: string,"p_no_owner"?: boolean,"p_no_source"?: boolean,"p_owner"?: string,"p_q": string,"p_source_key"?: string,"p_tag": string }; Returns: {
              "email": string,"first_name": string,"id": number,"last_name": string,"owner_user_id": string,"phone": string,"source": string,"tags": (string)[]
            }[]
                           },
"seed_test_record":
{ Args: { "p_client_id": number,"p_mailbox_id": number,"p_results": Json,"p_sent_at": string }; Returns: number
                           },
"send_gate_preview":
{ Args: { "p_at"?: string,"p_body"?: string,"p_channel": string,"p_client_id": number,"p_contact_id": number,"p_content_class": string,"p_purpose": string,"p_send_anyway"?: boolean,"p_workflow_id": number }; Returns: Json
                           },
"sender_domain_add":
{ Args: { "p_client_id": number,"p_domain": string }; Returns: number
                           },
"sender_domain_checked":
{ Args: { "p_client_id": number,"p_domain_id": number,"p_records": Json }; Returns: string
                           },
"sender_domain_links_checked":
{ Args: { "p_aligned": boolean,"p_client_id": number,"p_domain_id": number }; Returns: undefined
                           },
"sender_domain_remove":
{ Args: { "p_client_id": number,"p_domain_id": number }; Returns: undefined
                           },
"sender_health_apply":
{ Args: { "p_client_id": number,"p_health": Json,"p_mailbox_id": number }; Returns: boolean
                           },
"sender_mailbox_add":
{ Args: { "p_client_id": number,"p_domain_id": number,"p_first_name": string,"p_last_name": string,"p_person_id": string }; Returns: number
                           },
"sender_mailbox_connected":
{ Args: { "p_address": string,"p_client_id": number,"p_history_id": string,"p_mailbox_id": number,"p_secret": string,"p_user": string }; Returns: undefined
                           },
"sender_mailbox_remove":
{ Args: { "p_client_id": number,"p_mailbox_id": number }; Returns: boolean
                           },
"sender_mailbox_resume":
{ Args: { "p_client_id": number,"p_mailbox_id": number }; Returns: undefined
                           },
"sender_mailbox_secret_read":
{ Args: { "p_client_id": number,"p_mailbox_id": number }; Returns: string
                           },
"sender_mailbox_take":
{ Args: { "p_at": string,"p_mailbox": number }; Returns: boolean
                           },
"service_delete":
{ Args: { "p_id": number }; Returns: undefined
                           },
"service_save":
{ Args: { "p_client_id": number,"p_id": number,"p_service": Json }; Returns: number
                           },
"set_client_assignments":
{ Args: { "p_client_ids": (number)[],"p_member_id": number }; Returns: undefined
                           },
"set_member_role":
{ Args: { "p_client_ids"?: (number)[],"p_member_id": number,"p_role": string }; Returns: undefined
                           },
"signed_document_counts":
{ Args: Record<PropertyKey, never>; Returns: {
              "client_id": number,"signed": number
            }[]
                           },
"signing_audit_head":
{ Args: { "p_client_id": number,"p_request_id": number }; Returns: Json
                           },
"signing_bulk_claim":
{ Args: { "p_limit": number }; Returns: {
              "client_id": number,"item_id": number,"locked_until": string
            }[]
                           },
"signing_bulk_create":
{ Args: { "p_client_id": number,"p_selection": Json,"p_selection_label": string,"p_send_window": Json,"p_template_id": number }; Returns: number
                           },
"signing_bulk_pause":
{ Args: { "p_bulk_id": number,"p_client_id": number,"p_paused": boolean }; Returns: undefined
                           },
"signing_bulk_preview":
{ Args: { "p_client_id": number,"p_selection": Json,"p_template_id": number }; Returns: {
              "duplicates": number,"no_email": number,"skipped": Json,"total": number
            }[]
                           },
"signing_bulk_release":
{ Args: { "p_client_id": number,"p_item_id": number,"p_lock": string }; Returns: undefined
                           },
"signing_bulk_send":
{ Args: { "p_client_id": number,"p_item_id": number,"p_lock": string,"p_token_hash": string }; Returns: Json
                           },
"signing_code_message_begin":
{ Args: { "p_body": string,"p_client_id": number,"p_code_hash": string,"p_code_salt": string,"p_signer_id": number,"p_subject": string,"p_token_hash": string }; Returns: Json
                           },
"signing_code_message_finish":
{ Args: { "p_client_id": number,"p_error_code": string,"p_message_id": number,"p_permanent"?: boolean,"p_provider_id": string,"p_signer_id": number }; Returns: undefined
                           },
"signing_complete":
{ Args: { "p_client_id": number,"p_date_signed"?: string,"p_initials"?: string,"p_ip": string,"p_method": string,"p_next_token_hash"?: string,"p_signature_document_id"?: number,"p_signed_at": string,"p_signed_document_id": number,"p_signed_name": string,"p_signed_sha256": string,"p_signer_id": number,"p_token_hash": string,"p_user_agent": string }; Returns: undefined
                           },
"signing_consent":
{ Args: { "p_client_id": number,"p_disclosure_sha256": string,"p_disclosure_version": number,"p_ip": string,"p_signer_id": number,"p_token_hash": string,"p_user_agent": string }; Returns: undefined
                           },
"signing_copies_add":
{ Args: { "p_client_id": number,"p_copies": Json,"p_request_id": number }; Returns: number
                           },
"signing_copy_message_begin":
{ Args: { "p_body": string,"p_client_id": number,"p_copy_id": number,"p_subject": string,"p_token_hash": string }; Returns: Json
                           },
"signing_copy_message_finish":
{ Args: { "p_client_id": number,"p_copy_id": number,"p_error_code": string,"p_permanent"?: boolean,"p_provider_id": string }; Returns: undefined
                           },
"signing_copy_retry":
{ Args: { "p_client_id": number,"p_request_id": number }; Returns: number
                           },
"signing_copy_unsent":
{ Args: { "p_client_id": number,"p_code": string,"p_copy_id": number }; Returns: undefined
                           },
"signing_create":
{ Args: { "p_client_id": number,"p_contact_id": number,"p_document_id": number,"p_expires_at": string,"p_fields"?: Json,"p_not_excluded": boolean,"p_opportunity_id": number,"p_original_sha256": string,"p_page_count": number,"p_remind_every_days": number,"p_signers"?: Json,"p_source": string,"p_title": string }; Returns: number
                           },
"signing_create_from_template":
{ Args: { "p_client_id": number,"p_contact_id": number,"p_expires_at": string,"p_not_excluded": boolean,"p_opportunity_id": number,"p_remind_every_days": number,"p_template_id": number }; Returns: number
                           },
"signing_deadline":
{ Args: { "p_client_id": number,"p_expires_at": string,"p_request_id": number }; Returns: number
                           },
"signing_decline":
{ Args: { "p_client_id": number,"p_ip": string,"p_reason": string,"p_signer_id": number,"p_token_hash": string,"p_user_agent": string }; Returns: undefined
                           },
"signing_document_begin":
{ Args: { "p_client_id": number,"p_kek_version": string,"p_mime"?: string,"p_signer_id": number,"p_size": number,"p_token_hash": string,"p_wrapped_key": string }; Returns: {
              "id": number,"storage_path": string
            }[]
                           },
"signing_document_key":
{ Args: { "p_actor": string,"p_client_id": number,"p_document_id": number }; Returns: {
              "kek_version": string,"storage_path": string,"wrapped_key": string
            }[]
                           },
"signing_due_reminders":
{ Args: { "p_limit": number }; Returns: {
              "client_id": number,"signer_id": number
            }[]
                           },
"signing_email_states":
{ Args: { "p_client_id": number,"p_request_ids": (number)[] }; Returns: {
              "emailed": boolean,"held_positions": (number)[],"last_code": string,"last_decision": string,"last_kind": string,"request_id": number
            }[]
                           },
"signing_event_note":
{ Args: { "p_actor"?: string,"p_client_id": number,"p_dest": string,"p_ip": string,"p_kind": string,"p_signer_id": number,"p_token_hash": string,"p_user_agent": string }; Returns: boolean
                           },
"signing_field_fill":
{ Args: { "p_client_id": number,"p_signer_id": number,"p_token_hash": string,"p_values": Json }; Returns: undefined
                           },
"signing_hand_off":
{ Args: { "p_client_id": number,"p_email": string,"p_held_hash": string,"p_ip": string,"p_name": string,"p_reason": string,"p_signer_id": number,"p_token_hash": string,"p_user_agent": string }; Returns: string
                           },
"signing_held_due":
{ Args: { "p_limit": number }; Returns: {
              "client_id": number,"kind": string,"signer_id": number
            }[]
                           },
"signing_identity_set":
{ Args: { "p_checks": Json,"p_client_id": number,"p_request_id": number }; Returns: number
                           },
"signing_identity_state":
{ Args: { "p_client_id": number,"p_session_hash": string,"p_signer_id": number,"p_token_hash": string }; Returns: Json
                           },
"signing_identity_try":
{ Args: { "p_client_id": number,"p_hash": string,"p_ip": string,"p_session_hash": string,"p_signer_id": number,"p_token_hash": string,"p_user_agent": string }; Returns: string
                           },
"signing_in_person_cancel":
{ Args: { "p_actor": string,"p_client_id": number,"p_signer_id": number }; Returns: undefined
                           },
"signing_in_person_issue":
{ Args: { "p_actor": string,"p_client_id": number,"p_signer_id": number,"p_token_hash": string }; Returns: undefined
                           },
"signing_in_person_start":
{ Args: { "p_client_id": number,"p_signer_id": number }; Returns: string
                           },
"signing_issue_copy_token":
{ Args: { "p_client_id": number,"p_signer_id": number,"p_token_hash": string }; Returns: undefined
                           },
"signing_issue_token":
{ Args: { "p_client_id": number,"p_email": string,"p_expires_at": string,"p_signer_id": number,"p_token_hash": string }; Returns: undefined
                           },
"signing_last_activity":
{ Args: { "p_client_id": number,"p_request_ids": (number)[] }; Returns: {
              "at": string,"kind": string,"request_id": number
            }[]
                           },
"signing_message_begin":
{ Args: { "p_body": string,"p_client_id": number,"p_kind": string,"p_signer_id": number,"p_subject": string }; Returns: Json
                           },
"signing_message_finish":
{ Args: { "p_client_id": number,"p_error_code": string,"p_message_id": number,"p_permanent"?: boolean,"p_provider_id": string }; Returns: undefined
                           },
"signing_paper_requested":
{ Args: { "p_client_id": number,"p_ip": string,"p_signer_id": number,"p_token_hash": string,"p_user_agent": string }; Returns: undefined
                           },
"signing_renew":
{ Args: { "p_client_id": number,"p_expires_at": string,"p_request_id": number }; Returns: number
                           },
"signing_replace_signer":
{ Args: { "p_client_id": number,"p_email": string,"p_name": string,"p_reason": string,"p_signer_id": number }; Returns: Json
                           },
"signing_seal_key":
{ Args: Record<PropertyKey, never>; Returns: {
              "certificate_pem": string,"id": number,"kek_version": string,"sealed_key": string,"wrapped_key": string
            }[]
                           },
"signing_seal_key_put":
{ Args: { "p_certificate_pem": string,"p_kek_version": string,"p_sealed_key": string,"p_wrapped_key": string }; Returns: {
              "certificate_pem": string,"id": number,"kek_version": string,"sealed_key": string,"wrapped_key": string
            }[]
                           },
"signing_send_from_template":
{ Args: { "p_client_id": number,"p_contact_id": number,"p_engine_key": string,"p_expires_at": string,"p_opportunity_id": number,"p_template_id": number,"p_token_hash": string,"p_workflow_id": number }; Returns: number
                           },
"signing_template_save":
{ Args: { "p_client_id": number,"p_content"?: Json,"p_document_id": number,"p_expires_in_days": number,"p_fields": Json,"p_logo"?: string,"p_name": string,"p_not_excluded": boolean,"p_original_sha256": string,"p_page_count": number,"p_remind_every_days": number,"p_revision"?: number,"p_roles": Json,"p_template_id": number,"p_title": string }; Returns: number
                           },
"signing_verify":
{ Args: { "p_sha256": string }; Returns: Json
                           },
"signing_viewed":
{ Args: { "p_client_id": number,"p_ip": string,"p_signer_id": number,"p_token_hash": string,"p_user_agent": string }; Returns: undefined
                           },
"signing_void":
{ Args: { "p_client_id": number,"p_reason": string,"p_request_id": number }; Returns: undefined
                           },
"sms_number_member":
{ Args: { "p_client_id": number,"p_e164": string }; Returns: string
                           },
"sms_opt_in":
{ Args: { "p_client_id": number,"p_phone": string }; Returns: boolean
                           },
"sms_opt_out":
{ Args: { "p_client_id": number,"p_phone": string,"p_source": string }; Returns: boolean
                           },
"staff_alert_begin":
{ Args: { "p_body": string,"p_client_id": number,"p_job_id": number,"p_lock": string,"p_stored"?: string,"p_subject": string }; Returns: number
                           },
"staff_alerts_claim":
{ Args: { "p_limit": number }; Returns: {
              "appointment_id": number,"business": string,"calendar": string,"channel": string,"client_id": number,"client_zone": string,"contact_id": number,"contact_name": string,"job_id": number,"kind": string,"locked_until": string,"service": string,"starts_at": string,"to_address": string,"zone": string
            }[]
                           },
"staff_cell_code_make":
{ Args: { "p_client_id": number,"p_code": string,"p_stored": string,"p_user_id": string }; Returns: Json
                           },
"staff_cell_of_client":
{ Args: { "p_client_id": number,"p_phone": string }; Returns: boolean
                           },
"staff_cell_verify":
{ Args: { "p_code": string }; Returns: boolean
                           },
"staff_message_done":
{ Args: { "p_client_id": number,"p_code": string,"p_message_id": number,"p_outcome": string,"p_provider_id": string }; Returns: boolean
                           },
"state_deadline_done":
{ Args: { "p_client_id": number,"p_kind": string,"p_state": string }; Returns: boolean
                           },
"state_deadline_skip":
{ Args: { "p_client_id": number,"p_kind": string,"p_skip": boolean,"p_state": string }; Returns: boolean
                           },
"state_deadlines_due":
{ Args: { "p_client_id"?: number,"p_today"?: string }; Returns: {
              "agency_id": number,"applies_to": string,"client_id": number,"client_name": string,"due_on": string,"kind": string,"source_url": string,"state": string,"state_name": string,"what": string
            }[]
                           },
"state_deadlines_skipped":
{ Args: { "p_client_id"?: number }; Returns: {
              "agency_id": number,"client_id": number,"client_name": string,"kind": string,"skipped_at": string,"skipped_by": string,"state": string,"state_name": string,"what": string
            }[]
                           },
"state_setting_save":
{ Args: { "p_client_id": number,"p_document_id": number,"p_on": boolean,"p_setting": string }; Returns: undefined
                           },
"statement_figure_confirm":
{ Args: { "p_corrected": boolean,"p_key": string,"p_note": string,"p_opportunity_id": number,"p_proposed": number,"p_seen_at": string,"p_value": number }; Returns: undefined
                           },
"statement_read_claim":
{ Args: Record<PropertyKey, never>; Returns: {
              "attempts": number,"client_id": number,"id": number,"lender_hub": boolean,"opportunity_id": number,"vault_document_id": number
            }[]
                           },
"statement_read_discard":
{ Args: { "p_read_id": number }; Returns: undefined
                           },
"statement_read_fail":
{ Args: { "p_code": string,"p_read_id": number,"p_retry_at": string,"p_usage": Json }; Returns: boolean
                           },
"statement_read_key":
{ Args: { "p_read_id": number }; Returns: {
              "class": string,"kek_version": string,"storage_path": string,"wrapped_key": string
            }[]
                           },
"statement_read_request":
{ Args: { "p_document_ids": (number)[],"p_opportunity_id": number }; Returns: Json
                           },
"statement_read_save":
{ Args: { "p_flags": Json,"p_periods": Json,"p_read_id": number,"p_usage": Json }; Returns: boolean
                           },
"stip_ask_client":
{ Args: { "p_due_at": string,"p_expires_at": string,"p_stip_id": number }; Returns: number
                           },
"stips_ask_client":
{ Args: { "p_due_at": string,"p_expires_at": string,"p_stip_ids": (number)[] }; Returns: number
                           },
"stripe_event_done":
{ Args: { "p_event_id": string }; Returns: undefined
                           },
"stripe_event_seen":
{ Args: { "p_event_id": string }; Returns: boolean
                           },
"submission_mark_sent":
{ Args: { "p_document_ids": (number)[],"p_field_keys": (string)[],"p_submission_id": number }; Returns: undefined
                           },
"submission_package":
{ Args: { "p_channel": string,"p_issuer": string,"p_lender_id": number,"p_opportunity_id": number,"p_product": string,"p_stacking_ack": boolean }; Returns: number
                           },
"submission_set_status":
{ Args: { "p_decline_code": string,"p_status": string,"p_submission_id": number }; Returns: undefined
                           },
"subscription_cancel_begin":
{ Args: { "p_at_period_end": boolean,"p_subscription_id": number }; Returns: {
              "client_id": number,"provider": string,"provider_subscription_id": string
            }[]
                           },
"subscription_cancelled_here":
{ Args: { "p_actor": string,"p_at_period_end": boolean,"p_client_id": number,"p_subscription_id": number }; Returns: boolean
                           },
"subscription_from_provider":
{ Args: { "p_amount_cents": number,"p_amount_varies": boolean,"p_cancel_at_period_end": boolean,"p_canceled_at": string,"p_client_id": number,"p_customer_id": string,"p_description": string,"p_email": string,"p_interval": string,"p_interval_count": number,"p_next_charge_at": string,"p_plan_ref"?: string,"p_provider": string,"p_started_at": string,"p_status": string,"p_subscription_id": string,"p_synced_at": string,"p_trial_ends_at": string }; Returns: number
                           },
"subscription_invoice_keep":
{ Args: { "p_client_id": number,"p_hosted_url": string,"p_invoice_id": string,"p_number": string,"p_provider": string,"p_subscription_id": string,"p_total_cents": number }; Returns: number
                           },
"sync_import_opportunity":
{ Args: { "p_client_id": number,"p_row": Json }; Returns: number
                           },
"sync_import_task":
{ Args: { "p_client_id": number,"p_row": Json }; Returns: number
                           },
"sync_update_contact":
{ Args: { "p_changes": Json,"p_client_id": number,"p_contact_id": number }; Returns: undefined
                           },
"trifecta_client_ids":
{ Args: Record<PropertyKey, never>; Returns: (number)[]
                           },
"twilio_number_bought":
{ Args: { "p_actor": string,"p_client_id": number,"p_e164": string,"p_provider_ref": string }; Returns: number
                           },
"twilio_number_move_checked":
{ Args: { "p_client_id": number,"p_here": boolean,"p_provider_ref": string }; Returns: boolean
                           },
"twilio_number_move_drop":
{ Args: { "p_actor": string,"p_client_id": number,"p_provider_ref": string }; Returns: boolean
                           },
"twilio_number_move_save":
{ Args: { "p_actor": string,"p_before": Json,"p_client_id": number,"p_e164": string,"p_provider_ref": string,"p_service_sid": string }; Returns: boolean
                           },
"twilio_number_moves_of":
{ Args: { "p_client_id": number }; Returns: Json
                           },
"usage_take":
{ Args: { "p_always"?: boolean,"p_client_id": number,"p_metric": string,"p_qty": number }; Returns: string
                           },
"vault_access_page":
{ Args: { "p_client_id": number,"p_limit": number,"p_offset": number }; Returns: {
              "action": string,"contact_name": string,"created_at": string,"deal_name": string,"id": number,"item_class": string,"item_kind": string,"item_number": number,"reason": string,"reason_text": string,"refusal": string,"source": string,"user_id": string
            }[]
                           },
"vault_callback_record":
{ Args: { "p_client_id": number,"p_contact_id": number,"p_last4": string }; Returns: Json
                           },
"vault_dispose_claim":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"vault_dispose_due":
{ Args: { "p_after_id"?: number,"p_after_kind"?: string,"p_limit": number }; Returns: {
              "client_id": number,"id": number,"kind": string,"storage_path": string
            }[]
                           },
"vault_dispose_release":
{ Args: { "p_lock": string }; Returns: undefined
                           },
"vault_document_begin":
{ Args: { "p_class": string,"p_client_id": number,"p_contact_id": number,"p_kek_version": string,"p_lender_id"?: number,"p_mime": string,"p_opportunity_id": number,"p_size": number,"p_wrapped_key": string }; Returns: {
              "file_name": string,"id": number,"storage_path": string
            }[]
                           },
"vault_document_complete":
{ Args: { "p_document_id": number }; Returns: undefined
                           },
"vault_legal_hold_set":
{ Args: { "p_id": number,"p_kind": string,"p_on": boolean }; Returns: undefined
                           },
"vault_mark_disposed":
{ Args: { "p_client_id": number,"p_id": number,"p_kind": string }; Returns: undefined
                           },
"vault_open":
{ Args: { "p_id": number,"p_kind": string,"p_reason": string,"p_reason_text": string }; Returns: Json
                           },
"vault_open_bursts":
{ Args: { "p_client_id": number }; Returns: {
              "hour": string,"opens": number,"user_id": string
            }[]
                           },
"vault_removals_done":
{ Args: { "p_client_id": number,"p_paths": (string)[] }; Returns: number
                           },
"vault_removals_due":
{ Args: { "p_limit": number }; Returns: {
              "client_id": number,"storage_path": string
            }[]
                           },
"vault_value_review_decide":
{ Args: { "p_review_id": number,"p_use_new": boolean }; Returns: undefined
                           },
"vault_value_set":
{ Args: { "p_ciphertext": string,"p_client_id": number,"p_contact_id": number,"p_kek_version": string,"p_kind": string,"p_last4": string,"p_wrapped_key": string }; Returns: number
                           },
"watch_fee_record":
{ Args: { "p_funded_cents": number,"p_funded_on": string,"p_lender_id": number,"p_watch_id": number }; Returns: number
                           },
"watch_nothing_found":
{ Args: { "p_watch_id": number }; Returns: string
                           },
"webhook_delivery":
{ Args: { "p_client_id": number,"p_consents": Json,"p_endpoint_id": number,"p_external_id": string,"p_row": Json,"p_test"?: boolean }; Returns: {
              "contact_id": number,"duplicate": boolean,"event_id": number,"warnings": (string)[]
            }[]
                           },
"webhook_endpoint_create":
{ Args: { "p_auth_mode"?: string,"p_client_id": number,"p_direction": string,"p_field_list"?: (string)[],"p_header_name"?: string,"p_lead_source"?: boolean,"p_name": string,"p_payload_key_path"?: string,"p_preset"?: string,"p_url"?: string }; Returns: {
              "id": number,"public_id": string,"secret": string
            }[]
                           },
"webhook_endpoint_resolve":
{ Args: { "p_public_id": string }; Returns: {
              "auth_mode": string,"client_id": number,"enabled": boolean,"header_name": string,"id": number,"id_path": string,"lead_source": boolean,"mapping": Json,"name": string,"payload_key_path": string,"preset": string
            }[]
                           },
"webhook_endpoint_rotate":
{ Args: { "p_id": number }; Returns: string
                           },
"webhook_endpoint_urls":
{ Args: { "p_client_id": number }; Returns: {
              "id": number,"url": string
            }[]
                           },
"webhook_failure_record":
{ Args: { "p_client_id": number,"p_code": string,"p_event": string,"p_kind": string,"p_provider": string }; Returns: undefined
                           },
"webhook_outcome":
{ Args: { "p_account": string,"p_provider": string,"p_refused": boolean }; Returns: undefined
                           },
"winback_preview":
{ Args: { "p_client_id": number,"p_filter": Json }; Returns: Json
                           },
"winback_running":
{ Args: { "p_client_id": number }; Returns: Json
                           },
"winback_start":
{ Args: { "p_client_id": number,"p_definition": Json,"p_filter": Json,"p_name": string,"p_needs": (string)[],"p_started_by": string,"p_template_key": string }; Returns: Json
                           },
"workflow_delete":
{ Args: { "p_workflow_id": number }; Returns: undefined
                           },
"workflow_folder_delete":
{ Args: { "p_folder_id": number }; Returns: undefined
                           },
"workflow_move_runs":
{ Args: { "p_apply": boolean,"p_workflow_id": number }; Returns: number
                           },
"workflow_problems":
{ Args: { "p_client_id": number }; Returns: {
              "problems": number,"provider": string,"reason": string,"workflow_id": number
            }[]
                           },
"workflow_publish":
{ Args: { "p_expected_updated_at": string,"p_needs": (string)[],"p_workflow_id": number }; Returns: number
                           },
"workflow_restore":
{ Args: { "p_workflow_id": number }; Returns: undefined
                           },
"workflow_restore_version":
{ Args: { "p_version": number,"p_workflow_id": number }; Returns: undefined
                           },
"workflow_run_counts":
{ Args: { "p_client_id": number }; Returns: {
              "active": number,"failed": number,"last_run_at": string,"waiting": number,"workflow_id": number
            }[]
                           },
"workflow_set_aside_events":
{ Args: { "p_workflow_id": number }; Returns: {
              "created_at": string,"error_code": string,"id": number,"kind": string
            }[]
                           },
"workflow_set_enabled":
{ Args: { "p_enabled": boolean,"p_workflow_id": number }; Returns: undefined
                           },
"workflow_split_counts":
{ Args: { "p_node_id": string,"p_workflow_id": number }; Returns: {
              "path_id": string,"runs": number
            }[]
                           },
"workflow_step_counts":
{ Args: { "p_workflow_id": number }; Returns: {
              "failed": number,"held": number,"node_id": string,"reached": number
            }[]
                           },
"workflow_test_log":
{ Args: { "p_contact_id": number,"p_steps": Json,"p_workflow_id": number }; Returns: number
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
