package net.noahf.firegen.discord.incidents.structure;

import com.fasterxml.jackson.databind.annotation.JsonSerialize;
import lombok.Getter;
import lombok.experimental.Accessors;
import net.noahf.firegen.api.AutofilledCharSequence;
import net.noahf.firegen.api.incidents.status.IncidentStatus;
import net.noahf.firegen.discord.web.serializers.IncidentStatusSerializer;
import org.jetbrains.annotations.NotNull;

@Getter
@JsonSerialize(using = IncidentStatusSerializer.class)
public class IncidentStatusEmoji implements AutofilledCharSequence {

    public IncidentStatusEmoji(String name, String leftEmoji, String rightEmoji, String explain) {
        this.status = IncidentStatus.valueOf(name);
        this.leftEmoji = leftEmoji;
        this.rightEmoji = rightEmoji;
        this.explain = explain;
    }

    private final IncidentStatus status;
    private final String leftEmoji;
    private final String rightEmoji;
    private final @Accessors(fluent = true) String explain;

    public String getEmojisFormattedCombined() {
        return this.leftEmoji + this.rightEmoji;
    }

    @Override
    @NotNull
    public String toString() {
        return this.status.name();
    }
}
