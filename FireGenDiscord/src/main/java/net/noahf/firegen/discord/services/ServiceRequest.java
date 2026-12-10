package net.noahf.firegen.discord.services;

import net.noahf.firegen.api.AutofilledCharSequence;
import net.noahf.firegen.api.Contributor;

public interface ServiceRequest extends AutofilledCharSequence {

    String getAction();

    default String toStringUser(Contributor<?> user) {
        return toStringUserGlobal(user, getAction(), this);
    }

    static String toStringUserGlobal(Contributor<?> user, String action, Object changes) {
        return user.getUsername() + " " + action + ": " + changes.toString();
    }

}
