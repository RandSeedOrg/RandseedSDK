use super::StreamClientMessage;
use crate::room_authority::deserialize_server_time;
use serde::{
    de::{Error, MapAccess, Visitor},
    Deserialize, Deserializer, Serialize,
};
use serde_json::value::{to_raw_value, RawValue};
use std::{collections::BTreeMap, fmt};

/// Host time accompanying a Stream step or the original sample for each replay entry.
#[derive(Default)]
pub struct StreamClock {
    pub(super) step: Option<u64>,
    replay: Vec<Option<u64>>,
}

impl StreamClock {
    pub(super) fn replay(&self, index: usize) -> Option<u64> {
        self.replay.get(index).copied().flatten()
    }

    pub(super) fn is_present(&self) -> bool {
        self.step.is_some() || self.replay.iter().any(Option::is_some)
    }
}

#[derive(Serialize)]
#[serde(transparent)]
struct WireObject(BTreeMap<String, Box<RawValue>>);

impl<'de> Deserialize<'de> for WireObject {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct ObjectVisitor;

        impl<'de> Visitor<'de> for ObjectVisitor {
            type Value = WireObject;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("an object without duplicate fields")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut access: A) -> Result<WireObject, A::Error> {
                let mut fields = BTreeMap::new();
                while let Some((name, value)) = access.next_entry::<String, Box<RawValue>>()? {
                    if fields.insert(name, value).is_some() {
                        return Err(A::Error::custom("duplicate stream field"));
                    }
                }
                Ok(WireObject(fields))
            }
        }

        deserializer.deserialize_map(ObjectVisitor)
    }
}

impl WireObject {
    fn take_time(&mut self) -> serde_json::Result<Option<u64>> {
        let Some(raw) = self.0.remove("serverTimeMs") else {
            return Ok(None);
        };
        deserialize_server_time(&mut serde_json::Deserializer::from_str(raw.get()))
    }

    fn take_replay_times(&mut self) -> serde_json::Result<Vec<Option<u64>>> {
        let Some(raw) = self.0.get("replay") else {
            return Ok(Vec::new());
        };
        let mut steps: Vec<WireObject> = serde_json::from_str(raw.get())?;
        let times: Vec<_> = steps
            .iter_mut()
            .map(WireObject::take_time)
            .collect::<Result<_, _>>()?;
        self.0.insert("replay".into(), to_raw_value(&steps)?);
        Ok(times)
    }
}

pub(super) fn parse_message(text: &str) -> serde_json::Result<(StreamClientMessage, StreamClock)> {
    if let Ok(legacy) = serde_json::from_str(text) {
        return Ok((legacy, StreamClock::default()));
    }
    let mut wire: WireObject = serde_json::from_str(text)?;
    let mut clock = StreamClock::default();
    let kind: Option<String> = wire
        .0
        .get("type")
        .map(|kind| serde_json::from_str(kind.get()))
        .transpose()?;
    match kind.as_deref() {
        Some("step") => clock.step = wire.take_time()?,
        Some("hydrate") => clock.replay = wire.take_replay_times()?,
        _ => {}
    }
    let legacy_json = serde_json::to_string(&wire)?;
    Ok((serde_json::from_str(&legacy_json)?, clock))
}
