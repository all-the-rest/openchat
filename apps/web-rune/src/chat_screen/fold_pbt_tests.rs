use super::*;
use tear_pbt::prelude::*;

fn part(index: usize, text: &str) -> ChatPart {
    ChatPart::Text {
        id: format!("p{index}"),
        text: text.into(),
    }
}

#[tear_pbt::test]
fn repeated_snapshots_preserve_unmentioned_parts_and_unique_ids() {
    // Three four-bit selections; p3 can first appear in a snapshot.
    property(gens::usize_range(0..=0xfff), |_cx, selections| {
        let mut parts: Vec<_> = (0..3).map(|i| part(i, "local")).collect();
        for shift in [0, 4, 8] {
            let mask = selections >> shift;
            let snapshot: Vec<_> = (0..4)
                .filter(|i| mask & (1 << i) != 0)
                .map(|i| part(i, "snapshot"))
                .collect();
            let before = parts.clone();
            merge_snapshot_parts(&mut parts, snapshot.iter().cloned());

            for old in before {
                if !snapshot.iter().any(|p| p.id() == old.id()) {
                    prop_assert!(parts.contains(&old));
                }
            }
            let ids: std::collections::HashSet<_> = parts.iter().map(ChatPart::id).collect();
            prop_assert!(ids.len() == parts.len());
        }
    })
    .id("repeated_snapshots_preserve_unmentioned_parts_and_unique_ids")
    .check();
}
