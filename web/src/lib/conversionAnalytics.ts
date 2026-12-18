import { supabase } from '@/lib/supabase';

export type ConversionPage = 'dashboard' | 'tournament' | 'account' | 'navigation';
export type ConversionFeature = 'general' | 'instant_replay' | 'broadcast' | 'branding' | 'sponsors' | 'multi_camera' | 'templates' | 'formats' | 'pricing';
type ConversionEvent = 'welcome_modal_viewed' | 'upgrade_button_clicked' | 'premium_feature_clicked' | 'upgrade_modal_viewed' | 'pricing_page_viewed';

export function trackConversion(event: ConversionEvent, page: ConversionPage, feature: ConversionFeature): void {
  if (!supabase) return;
  const key = crypto.randomUUID();
  void supabase.rpc('record_director_conversion', { p_event: event, p_page: page, p_feature: feature, p_key: key })
    .then(({ error }) => { if (error) console.error('Unable to record conversion event.', error); });
}
