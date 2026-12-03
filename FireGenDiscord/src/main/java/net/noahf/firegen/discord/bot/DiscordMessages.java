package net.noahf.firegen.discord.bot;

import net.dv8tion.jda.api.EmbedBuilder;
import net.dv8tion.jda.api.entities.Message;
import net.dv8tion.jda.api.interactions.callbacks.IMessageEditCallback;
import net.dv8tion.jda.api.interactions.callbacks.IReplyCallback;
import net.noahf.firegen.discord.services.ServiceResponse;
import net.noahf.firegen.discord.utilities.Log;
import net.noahf.firegen.discord.utilities.Time;
import net.noahf.firegen.discord.utilities.errors.FireGenError;
import org.jetbrains.annotations.Nullable;

import java.awt.*;
import java.util.ArrayList;
import java.util.Random;
import java.util.concurrent.TimeUnit;

public class DiscordMessages {

    public static Color randomColorForEmbed() {
        Random color = new Random(System.currentTimeMillis());
        return new Color(
                color.nextInt(0, 255), color.nextInt(0, 255), color.nextInt(0, 255)
        );
    }

    public static void error(IReplyCallback event, String message) {
        DiscordMessages.error(event, message, null, false);
    }

    public static void error(IReplyCallback event, String message, @Nullable Exception cause) {
        error(event, message, cause, true);
    }

    public static void error(IReplyCallback event, FireGenError error) {
        EmbedBuilder builder = new EmbedBuilder()
                .setColor(new Color(121, 0, 0))
                .setTitle("An error occurred")
                .addField(error.getErrorCode().name() + " (" + error.getErrorCode().getCode() + ")",
                        error.getTextOnlyMessage(), true
                );

        Log.error(event.getUser().getName() + " got error " + error.getErrorCode().name() + ": \"" + error.getTextOnlyMessage() + "\"");
        if (event.isAcknowledged()) {
            event.getHook().editOriginalEmbeds(builder.build()).queue();
            // if this interaction has already been acknowledged, then we can't reply again so we must instead edit
        } else {
            // if the interaction has never been acknowledged, we can safely send a reply embed
            event.replyEmbeds(builder.build()).setEphemeral(true).queue();
        }
    }

    public static void error(IReplyCallback event, String message, @Nullable Exception cause, boolean print) {
        if (cause instanceof FireGenError error) {
            error(event, error);
            return;
        }

        EmbedBuilder responseBuilder = new EmbedBuilder()
                .setColor(new Color(121, 0, 0))
                .setTitle("An error occurred")
                .setDescription(message)
                .setFooter("Try again later or with different parameters.");

        if (cause != null) {
            if (print) cause.printStackTrace(System.err);
            responseBuilder = responseBuilder
                    .addField("Caused by:", truncate(cause.toString(), 1024-("Caused by:".length()), "..."), false);
        }

        Log.error(event.getUser().getName() + " got an error: \"" + message + "\"" + (cause != null ? " [caused by \"" + cause + "\"]" : ""));
        if (event.isAcknowledged()) {
            event.getHook().editOriginalEmbeds(responseBuilder.build()).queue();
            // if this interaction has already been acknowledged, then we can't reply again so we must instead edit
        } else {
            // if the interaction has never been acknowledged, we can safely send a reply embed
            event.replyEmbeds(responseBuilder.build()).setEphemeral(true).queue();
        }
    }

    public static void selfDestruct(IReplyCallback event, int selfDestructAfter, String message) {
        long destruct = Time.getUnixOffset(selfDestructAfter + 1, TimeUnit.SECONDS);
        message = message +
                "\n\n-# This message will self-destruct <t:" + destruct + ":R>";

        if (event.isAcknowledged()) {
            // if this interaction has already been acknowledged, then we can't reply again so we must instead edit
            event.getHook().editOriginal(message).setComponents(new ArrayList<>()).complete().delete().queueAfter(selfDestructAfter, TimeUnit.SECONDS);
        } else {
            // if the interaction has never been acknowledged, we can safely send a reply embed
            event.reply(message).setEphemeral(true).complete().deleteOriginal().queueAfter(selfDestructAfter, TimeUnit.SECONDS);
        }
    }

    public static void selfDestructEdit(IMessageEditCallback event, int selfDestructAfter, String message) {
        long destruct = Time.getUnixOffset(selfDestructAfter + 1, TimeUnit.SECONDS);
        message = message +
                "\n\n-# This message will self-destruct <t:" + destruct + ":R>";

        event.editMessage(message)
                .setComponents(new ArrayList<>())
                .complete()
                .deleteOriginal()
                .queueAfter(selfDestructAfter, TimeUnit.SECONDS);
    }

    public static void noMessage(IReplyCallback event, ServiceResponse<?> status) {
       DiscordMessages.noMessage(event, status, Void.class);
    }

    public static void noMessage(IReplyCallback event, ServiceResponse<?> status, Class<?> doNotReturnOfType) {
        if (event.isAcknowledged()) {
            if (status.hasObject() || status.isResponseType(doNotReturnOfType)) return;
            event.getHook().deleteOriginal().queue();
        } else {
            event.reply(" ").setEphemeral(true).complete().deleteOriginal().queue();
        }
    }

    public static void noMessageEdit(IMessageEditCallback event) {
        event.deferEdit().complete().deleteOriginal().queue();
    }


    public static String truncate(String message, int length, String end) {
        if (message.length() > length) {
            return message.substring(0, length - end.length()) + end;
        }
        return message;
    }

    public static String createLink(Message message) {
        if (message == null) {
            return null;
        }

        return String.format(
                "https://discord.com/channels/%d/%d/%d",
                message.getGuildIdLong(),
                message.getChannelIdLong(),
                message.getIdLong()
        );
    }

}
